/**
 * 音频引擎：Web Audio 封装（解码缓存 + 播放控制 + 提示音 + 页面隐藏自动挂起）。
 *
 * - play(bytes, opts)：decodeAudioData + AudioBufferSourceNode；assetId 相同的音频只解码一次
 *   （缓存 AudioBuffer）。decodeAudioData 会接管 ArrayBuffer，内部先复制，不污染调用方数据。
 * - 音量 0..1，经 GainNode 控制，播放中可动态调节。
 * - beep(freq, ms)：正弦振荡 + 起音/释音包络，避免爆音。
 * - playTone(freq, ms, type, volume)：可指定波形（正弦/方波/三角/锯齿）的振荡器音调，
 *   供 lib-synth 的 'synth' 服务桥接（编辑器与导出播放器共用）。
 * - document.visibilitychange：页面隐藏自动 suspend、恢复可见时自动 resume
 *   （手动 suspend 过的不被自动恢复）；dispose 移除监听。
 * - 无 Web Audio 环境（SSR/测试）下全部方法静默降级为空操作。
 */
export interface AudioHandle {
  /** 停止播放（幂等） */
  stop(): void;
  /** 设置音量 0..1（未开始播放时缓存，开始后生效于 GainNode） */
  setVolume(v: number): void;
  /** 播放自然结束或被停止后兑现（「播放直到结束」积木用） */
  readonly done: Promise<void>;
}

export interface PlayOptions {
  /** 资源 id（相同 id 复用解码缓存） */
  assetId?: string;
  /** 音量 0..1，默认 1 */
  volume?: number;
  /** 循环播放，默认 false */
  loop?: boolean;
}

interface ActiveVoice {
  stop(): void;
}

const clamp01 = (v: number): number => Math.min(Math.max(Number.isFinite(v) ? v : 0, 0), 1);

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private active = new Set<ActiveVoice>();
  private manualSuspended = false;
  private autoHidden = false;
  private disposed = false;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
  }

  /** 播放一段音频数据（AudioBuffer 源）。解码完成后自动开始；失败静默。 */
  play(bytes: ArrayBuffer, opts: PlayOptions = {}): AudioHandle {
    const state = {
      source: null as AudioBufferSourceNode | null,
      gain: null as GainNode | null,
      stopped: false,
      volume: clamp01(opts.volume ?? 1),
    };
    const voice: ActiveVoice = {
      stop: (): void => {
        if (state.stopped) return;
        state.stopped = true;
        if (state.source !== null) {
          try {
            state.source.stop();
          } catch {
            // 已自然结束/未开始：忽略
          }
        }
        this.active.delete(voice);
      },
    };
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const voice2: ActiveVoice = {
      stop: (): void => {
        voice.stop();
        resolveDone();
      },
    };
    const start = (buffer: AudioBuffer): void => {
      if (state.stopped) return;
      const ctx = this.ensureContext();
      if (ctx === null) {
        resolveDone();
        return;
      }
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const gain = ctx.createGain();
      gain.gain.value = state.volume;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = opts.loop ?? false;
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        this.active.delete(voice2);
        resolveDone();
      };
      state.gain = gain;
      state.source = source;
      this.active.add(voice2);
      source.start();
    };

    const cached = opts.assetId !== undefined ? this.buffers.get(opts.assetId) : undefined;
    if (cached !== undefined) {
      start(cached);
    } else {
      void this.decode(bytes, opts.assetId)
        .then((buffer) => {
          if (buffer !== null) start(buffer);
        })
        .catch(() => {
          // 解码失败只影响该音频，静默；done 兑现以免「播放直到结束」永挂
          resolveDone();
        });
    }

    return {
      stop: voice2.stop,
      setVolume: (v: number): void => {
        state.volume = clamp01(v);
        if (state.gain !== null) state.gain.gain.value = state.volume;
      },
      done,
    };
  }

  /** 播放提示音：freq 赫兹、ms 毫秒的正弦音（带起音/释音包络）。 */
  beep(freq = 440, ms = 200): AudioHandle {
    const state = { gain: null as GainNode | null, stopped: false, volume: 0.5 };
    let voice: ActiveVoice = { stop: (): void => {} };
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const ctx = this.ensureContext();
    if (ctx !== null) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const dur = Math.max(0.02, ms / 1000);
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      const peak = Math.max(0.0001, state.volume);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      gain.gain.setValueAtTime(peak, t + Math.max(0.011, dur - 0.03));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = Math.max(0, freq);
      osc.connect(gain).connect(ctx.destination);
      osc.onended = () => {
        this.active.delete(voice);
        resolveDone();
      };
      voice = {
        stop: (): void => {
          if (state.stopped) return;
          state.stopped = true;
          try {
            osc.stop();
          } catch {
            // 已结束：忽略
          }
          this.active.delete(voice);
          resolveDone();
        },
      };
      this.active.add(voice);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      state.gain = gain;
      resolveDone();
    }
    return {
      stop: voice.stop,
      setVolume: (v: number): void => {
        state.volume = clamp01(v);
        if (state.gain !== null) state.gain.gain.value = state.volume;
      },
      done,
    };
  }

  /**
   * 播放合成音调：指定波形（正弦/方波/三角/锯齿）的振荡器 + 起音/释音包络防爆音。
   * done 在自然结束或被停止后兑现；无 Web Audio 环境下立即兑现（等待类积木不悬挂）。
   */
  playTone(
    freq = 440,
    ms = 500,
    type: 'sine' | 'square' | 'triangle' | 'sawtooth' = 'sine',
    volume = 0.5,
  ): AudioHandle {
    const state = { gain: null as GainNode | null, stopped: false, volume: clamp01(volume) };
    let voice: ActiveVoice = { stop: (): void => {} };
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const ctx = this.ensureContext();
    if (ctx !== null) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const dur = Math.max(0.02, ms / 1000);
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      const peak = Math.max(0.0001, state.volume);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      gain.gain.setValueAtTime(peak, t + Math.max(0.011, dur - 0.03));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = Math.max(0, freq);
      osc.connect(gain).connect(ctx.destination);
      osc.onended = () => {
        this.active.delete(voice);
        resolveDone();
      };
      voice = {
        stop: (): void => {
          if (state.stopped) return;
          state.stopped = true;
          try {
            osc.stop();
          } catch {
            // 已结束：忽略
          }
          this.active.delete(voice);
          resolveDone();
        },
      };
      this.active.add(voice);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      state.gain = gain;
    } else {
      // 无音频环境（SSR/测试）：立即完成，等待 done 的调用方不悬挂
      resolveDone();
    }
    return {
      stop: voice.stop,
      setVolume: (v: number): void => {
        state.volume = clamp01(v);
        if (state.gain !== null) state.gain.gain.value = state.volume;
      },
      done,
    };
  }

  /** 停止全部正在播放的声音。 */
  stopAll(): void {
    for (const voice of [...this.active]) voice.stop();
  }

  /** 手动挂起（页面隐藏的自动挂起不会被自动恢复覆盖）。 */
  suspend(): void {
    this.manualSuspended = true;
    void this.ctx?.suspend().catch(() => {});
  }

  /** 手动恢复。 */
  resume(): void {
    this.manualSuspended = false;
    void this.ctx?.resume().catch(() => {});
  }

  /** 停止全部播放、清空解码缓存、移除监听并关闭上下文（幂等）。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopAll();
    this.buffers.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  // ---------- 内部 ----------

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx !== null) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    this.ctx = new AudioContext();
    return this.ctx;
  }

  private async decode(bytes: ArrayBuffer, assetId?: string): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (ctx === null) return null;
    const copy = bytes.slice(0); // decodeAudioData 会接管 buffer，先复制
    try {
      const buffer = await ctx.decodeAudioData(copy);
      if (assetId !== undefined) this.buffers.set(assetId, buffer);
      return buffer;
    } catch {
      return null;
    }
  }

  private handleVisibility = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.autoHidden = true;
      void this.ctx?.suspend().catch(() => {});
    } else {
      const resume = this.autoHidden && !this.manualSuspended;
      this.autoHidden = false;
      if (resume) void this.ctx?.resume().catch(() => {});
    }
  };
}

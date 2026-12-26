/**
 * 音频编辑器 v0.1：
 * - 导入（file audio/* → asset）；列表 + 选择；删除。
 * - 波形可视化：AudioContext.decodeAudioData → 每列 min/max 绘制；滚轮缩放；拖选选择区。
 * - 剪辑：选择区裁剪（slice → 自实现 16bit PCM mono WAV 编码替换 asset）；
 *   淡入/淡出（线性 ramp 应用到选择区）。
 * - 播放（getRuntime()?.audio.play，assetId 复用解码缓存）/ 停止；音量经 AudioHandle.setVolume。
 *   playbackRate 暂不支持（AudioEngine 无速率参数，报告已注明）；效果链 v1 = 音量 + 淡入淡出。
 * 多轨：列表即轨道，v1 单轨播放。
 */
import type { AssetEntry, ProjectDoc } from '@failfish-studio/core';
import { addAsset, makeAssetId, removeAsset } from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { Button, EmptyState, Icon, NumberField, Select } from '@failfish-studio/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getRuntime } from '../runtime/editor-runtime';
import type { AudioHandle } from '@failfish-studio/engine';

export function SoundsPanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [volume, setVolume] = useState(1);
  const [samplesPerPx, setSamplesPerPx] = useState(256);
  const [selStart, setSelStart] = useState(0);
  const [selEnd, setSelEnd] = useState(0);
  const [playing, setPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bufferCache = useRef(new Map<string, AudioBuffer>());
  const playHandle = useRef<AudioHandle | null>(null);
  const selectionAnchor = useRef<number | null>(null);

  const sounds = doc !== null ? Object.values(doc.assets).filter((a) => a.kind === 'audio') : [];
  const asset = selectedAssetId !== null ? sounds.find((a) => a.id === selectedAssetId) : undefined;

  useEffect(() => {
    return () => {
      playHandle.current?.stop();
      void audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const ensureCtx = (): AudioContext | null => {
    if (typeof AudioContext === 'undefined') return null;
    audioCtxRef.current ??= new AudioContext();
    return audioCtxRef.current;
  };

  const decode = async (entry: AssetEntry): Promise<AudioBuffer | null> => {
    const cached = bufferCache.current.get(entry.id);
    if (cached !== undefined) return cached;
    const ctx = ensureCtx();
    if (ctx === null || entry.data === undefined) return null;
    try {
      const copy = entry.data.slice().buffer;
      const buf = await ctx.decodeAudioData(copy as ArrayBuffer);
      bufferCache.current.set(entry.id, buf);
      return buf;
    } catch {
      useUiStore.getState().pushToast(`音频解码失败：${entry.name}`, 'error');
      return null;
    }
  };

  // 波形绘制
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || asset === undefined) return;
    let cancelled = false;
    void decode(asset).then((buffer) => {
      if (cancelled || buffer === null || canvas === null) return;
      drawWave(canvas, buffer, samplesPerPx);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset?.id, asset?.data, samplesPerPx]);

  const importAudio = (file: File): void => {
    void file.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf);
      const entry: AssetEntry = {
        id: makeAssetId(),
        name: file.name,
        kind: 'audio',
        mime: file.type || 'audio/wav',
        data: bytes,
        meta: { size: bytes.byteLength },
      };
      projectActions.apply('导入声音', (d) => {
        addAsset(d, entry);
      });
      setSelectedAssetId(entry.id);
      setSelStart(0);
      setSelEnd(0);
    });
  };

  // ---------- 剪辑（自实现 16bit PCM mono WAV） ----------

  const applyProcessed = (buffer: AudioBuffer, label: string, region: { from: number; to: number }): void => {
    if (asset === undefined) return;
    const sampleRate = buffer.sampleRate;
    const from = Math.max(0, Math.floor(region.from * sampleRate));
    const to = Math.min(buffer.length, Math.ceil(region.to * sampleRate));
    const channels = buffer.numberOfChannels;
    const length = to - from;
    const mono = new Float32Array(Math.max(0, length));
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) mono[i] += data[from + i] ?? 0;
    }
    if (channels > 1) {
      for (let i = 0; i < mono.length; i++) mono[i] /= channels;
    }
    if (label === '淡入' || label === '淡出') {
      applyLinearFade(mono, label === '淡入');
    }
    const wav = encodeWav16Mono(mono, sampleRate);
    bufferCache.current.delete(asset.id);
    projectActions.apply(`${label}（音频编辑）`, (d: ProjectDoc) => {
      const entry = d.assets[asset.id];
      if (entry === undefined) return;
      d.assets[asset.id] = { ...entry, data: wav, mime: 'audio/wav' };
    });
    setSelStart(0);
    setSelEnd(0);
  };

  const hasSelection = selEnd > selStart + 0.001 && asset !== undefined;
  const bufferOfAsset = (): Promise<AudioBuffer | null> => (asset !== undefined ? decode(asset) : Promise.resolve(null));

  const play = (): void => {
    const rt = getRuntime();
    if (rt === null || asset === undefined || asset.data === undefined) return;
    playHandle.current?.stop();
    playHandle.current = rt.audio.play(asset.data.slice().buffer as ArrayBuffer, { assetId: asset.id, volume });
    setPlaying(true);
    window.setTimeout(() => setPlaying(false), 400);
  };
  const stop = (): void => {
    playHandle.current?.stop();
    playHandle.current = null;
    setPlaying(false);
  };

  // 选择区拖选（画布逻辑坐标 0..duration 秒）
  const timeAt = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    void bufferCache;
    const buffer = asset !== undefined ? bufferCache.current.get(asset.id) : undefined;
    const duration = buffer?.duration ?? 0;
    return Math.max(0, Math.min(duration, ratio * duration));
  };

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">声音 · {asset?.name ?? '未选择'}</span>
        <label className="ff-button ff-button--sm ff-button--secondary" style={{ cursor: 'pointer' }}>
          <Icon name="plus" size={13} />
          导入声音（wav / ogg / mp3）
          <input
            type="file"
            accept="audio/*"
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (file !== undefined) importAudio(file);
              e.currentTarget.value = '';
            }}
          />
        </label>
        {sounds.length > 0 ? (
          <Select
            value={asset?.id ?? ''}
            options={sounds.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => {
              setSelectedAssetId(v === '' ? null : v);
              setSelStart(0);
              setSelEnd(0);
            }}
            aria-label="选择声音"
          />
        ) : null}
      </div>
      <div className="ff-ed__scroll">
        {asset === undefined ? (
          <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
            <EmptyState icon="sound" title="暂无声音" description="导入音频文件开始编辑" />
          </div>
        ) : (
          <>
            <div className="ff-snd__wave-wrap">
              <canvas
                ref={canvasRef}
                className="ff-snd__wave"
                aria-label={`「${asset.name}」的波形图`}
                onWheel={(e) => {
                  e.preventDefault();
                  setSamplesPerPx((s) => Math.max(8, Math.min(8192, Math.round(s * (e.deltaY > 0 ? 1.3 : 1 / 1.3)))));
                }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  selectionAnchor.current = timeAt(e);
                  setSelStart(selectionAnchor.current);
                  setSelEnd(selectionAnchor.current);
                }}
                onPointerMove={(e) => {
                  if (selectionAnchor.current === null) return;
                  const t = timeAt(e);
                  setSelStart(Math.min(selectionAnchor.current, t));
                  setSelEnd(Math.max(selectionAnchor.current, t));
                }}
                onPointerUp={() => {
                  selectionAnchor.current = null;
                }}
                onPointerCancel={() => {
                  selectionAnchor.current = null;
                }}
              />
              {selEnd > selStart ? (
                <div
                  className="ff-snd__sel"
                  style={{
                    left: `${selRatio(selStart, asset.id, bufferCache.current)}%`,
                    width: `${selRatio(selEnd, asset.id, bufferCache.current) - selRatio(selStart, asset.id, bufferCache.current)}%`,
                  }}
                />
              ) : null}
            </div>
            <div className="ff-ed__row" style={{ flexWrap: 'wrap' }}>
              <Button size="sm" variant="primary" onClick={play}>
                <Icon name="play" size={13} />
                播放{playing ? '…' : ''}
              </Button>
              <Button size="sm" variant="secondary" onClick={stop}>
                <Icon name="stop" size={13} />
                停止
              </Button>
              <NumberField
                label="音量"
                value={Math.round(volume * 100)}
                min={0}
                max={100}
                onChange={(v) => {
                  const next = Math.min(1, Math.max(0, v / 100));
                  setVolume(next);
                  playHandle.current?.setVolume(next);
                }}
              />
              <span className="ff-ed__hint">选择区 {selEnd > selStart ? `${selStart.toFixed(2)}s – ${selEnd.toFixed(2)}s` : '（拖选波形）'}</span>
            </div>
            <div className="ff-ed__row" style={{ flexWrap: 'wrap' }}>
              <Button
                size="sm"
                variant="secondary"
                disabled={!hasSelection}
                onClick={() => {
                  void bufferOfAsset().then((b) => {
                    if (b !== null) applyProcessed(b, '裁剪', { from: selStart, to: selEnd });
                  });
                }}
              >
                <Icon name="check" size={13} />
                裁剪到选择区（导出 WAV）
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!hasSelection}
                onClick={() => {
                  void bufferOfAsset().then((b) => {
                    if (b !== null) applyProcessed(b, '淡入', { from: selStart, to: selEnd });
                  });
                }}
              >
                淡入
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!hasSelection}
                onClick={() => {
                  void bufferOfAsset().then((b) => {
                    if (b !== null) applyProcessed(b, '淡出', { from: selStart, to: selEnd });
                  });
                }}
              >
                淡出
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  const id = asset.id;
                  setSelectedAssetId(null);
                  projectActions.apply('删除声音', (d) => {
                    removeAsset(d, id);
                  });
                }}
              >
                <Icon name="trash" size={13} />
                删除声音
              </Button>
              <span className="ff-ed__hint">v1 效果链 = 音量 + 淡入/淡出；速度（playbackRate）暂不支持。</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- 波形 / WAV 工具 ----------------

function selRatio(t: number, assetId: string, cache: ReadonlyMap<string, AudioBuffer>): number {
  const buffer = cache.get(assetId);
  if (buffer === undefined || buffer.duration <= 0) return 0;
  return Math.max(0, Math.min(100, (t / buffer.duration) * 100));
}

function drawWave(canvas: HTMLCanvasElement, buffer: AudioBuffer, samplesPerPx: number): void {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const w = canvas.clientWidth > 0 ? canvas.clientWidth : 600;
  const h = canvas.clientHeight > 0 ? canvas.clientHeight : 140;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  ctx.fillRect(0, h / 2 - 0.5, w, 1);
  const data = buffer.getChannelData(0);
  const total = data.length;
  const cols = Math.max(1, Math.floor(w));
  const perCol = Math.max(1, Math.floor(samplesPerPx));
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)';
  ctx.fillStyle = 'rgba(59, 130, 246, 0.55)';
  for (let x = 0; x < cols; x++) {
    const start = Math.floor((x / cols) * total);
    const end = Math.min(total, start + perCol);
    if (start >= end) continue;
    let min = 1;
    let max = -1;
    for (let i = start; i < end; i++) {
      const v = data[i] ?? 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const y1 = ((1 - max) / 2) * h;
    const y2 = ((1 - min) / 2) * h;
    ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }
}

function applyLinearFade(mono: Float32Array, fadeIn: boolean): void {
  const n = mono.length;
  if (n < 2) return;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const factor = fadeIn ? t : 1 - t;
    mono[i] = (mono[i] ?? 0) * factor;
  }
}

/** 16bit PCM mono WAV 编码（简版：44 字节头 + 数据） */
function encodeWav16Mono(samples: ReadonlyFloat32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const writeStr = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    offset += 2;
  }
  return bytes;
}

/** 仅类型别名（Float32Array 的只读视图语义） */
type ReadonlyFloat32Array = Float32Array;

/**
 * 动画面板（center 折叠面板，组件 id 'edit.animation'）。
 *
 * - 左：动画资产列表（新建 / 复制 / 删除 / 导入导出 .json，导入走 validateSkeleton 校验）
 * - 中：canvas 时间线（骨骼轨道 + 关键帧菱形，拖动改 t / 双击编辑，播放头拖动）
 *   + 骨架预览（播放循环只画局部 canvas，**预览不落文档**；编辑值才经 apply 入档）
 * - 右：检查器（关键帧字段与缓动 / 片段属性 / 状态机编辑器 / 骨架树）
 *
 * 编辑能力的注入见 ui-context.ts（ModuleUiContext；宿主调用 registerUi 时提供）。
 * 播放预览用 requestAnimationFrame 局部驱动（工作区缩放同款思路），不写
 * ObjectNode.transform，不产生历史记录。
 */
import type { AnimationAsset, ObjectNode, ProjectDoc } from '@failfish-studio/core';
import { addAnimation, isObjectNode, removeAnimation, updateAnimation } from '@failfish-studio/core';
import { Badge, Button, Checkbox, EmptyState, IconButton, NumberField, Select, TextField } from '@failfish-studio/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  asSkeletonData,
  createDefaultSkeleton,
  listSkeletonAssets,
  makeAnimationId,
  makeBoneId,
  makeClipId,
  makePartId,
  makeStateId,
  parseWhen,
  composeWhen,
  SKELETON_FORMAT,
  SKELETON_FORMAT_V1,
  validateSkeleton,
  type AnimationClip,
  type AnimationState,
  type BoneKeyframe,
  type SkeletonData,
  type SkeletonPart,
  type WhenParts,
} from '../model';
import { sampleTrack } from '../easing';
import { partWorldTransform, poseAt } from '../pose';
import { useModuleUi } from '../ui-context';
import { TimelineCanvas, type KeySelection, type TimelineCanvasHandle } from './TimelineCanvas';

export function AnimationPanel(): ReactNode {
  const ui = useModuleUi();
  const store = ui?.useProjectStore();
  const doc = store?.doc ?? null;

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedBoneId, setSelectedBoneId] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<KeySelection | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [displayMs, setDisplayMs] = useState(0);

  const timelineRef = useRef<TimelineCanvasHandle>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const playheadRef = useRef(0);
  const playingRef = useRef(false);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const clipRef = useRef<AnimationClip | null>(null);
  const dataRef = useRef<SkeletonData | null>(null);
  const docRef = useRef<ProjectDoc | null>(null);

  const assets = doc !== null ? listSkeletonAssets(doc) : [];
  const asset: AnimationAsset | undefined = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0],
    [assets, selectedAssetId],
  );
  const data = asset === undefined ? null : asSkeletonData(asset.data);
  const clip: AnimationClip | undefined = useMemo(
    () => data?.clips.find((c) => c.id === selectedClipId) ?? data?.clips[0],
    [data, selectedClipId],
  );
  clipRef.current = clip ?? null;
  dataRef.current = data;
  docRef.current = doc;

  const apply = store?.apply;
  const pushToast = ui?.useUiStore.getState().pushToast;

  const dataErrors = data === null ? [] : validateSkeleton(data);

  // ---------- 预览绘制（不落文档） ----------

  const drawPreview = useCallback((tMs: number): void => {
    const canvas = previewCanvasRef.current;
    const skeleton = dataRef.current;
    const clipCurrent = clipRef.current;
    if (canvas === null || skeleton === null || clipCurrent === null || clipCurrent === undefined) return;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const width = Math.round(cssW * dpr);
    const height = Math.round(cssH * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const poses = poseAt(skeleton, clipCurrent, tMs);
    const rad = Math.PI / 180;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const joints: Array<{ x: number; y: number }> = [];
    for (const pose of poses) {
      const bone = skeleton.bones.find((b) => b.id === pose.boneId);
      const length = bone?.length ?? 40;
      const tipX = pose.worldX + Math.cos(pose.worldRotation * rad) * length * pose.worldScaleX;
      const tipY = pose.worldY + Math.sin(pose.worldRotation * rad) * length * pose.worldScaleY;
      joints.push({ x: pose.worldX, y: pose.worldY }, { x: tipX, y: tipY });
      minX = Math.min(minX, pose.worldX, tipX);
      maxX = Math.max(maxX, pose.worldX, tipX);
      minY = Math.min(minY, pose.worldY, tipY);
      maxY = Math.max(maxY, pose.worldY, tipY);
    }
    if (joints.length === 0) return;
    const pad = 24;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min((cssW - pad * 2) / spanX, (cssH - pad * 2) / spanY, 3);
    const offX = (cssW - spanX * scale) / 2 - minX * scale;
    const offY = (cssH - spanY * scale) / 2 - minY * scale;
    const toPx = (x: number, y: number): { px: number; py: number } => ({ px: x * scale + offX, py: y * scale + offY });

    // 原点十字
    const origin = toPx(0, 0);
    ctx.strokeStyle = 'rgba(100,116,139,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(origin.px - 6, origin.py);
    ctx.lineTo(origin.px + 6, origin.py);
    ctx.moveTo(origin.px, origin.py - 6);
    ctx.lineTo(origin.px, origin.py + 6);
    ctx.stroke();

    for (const pose of poses) {
      const bone = skeleton.bones.find((b) => b.id === pose.boneId);
      const length = bone?.length ?? 40;
      const tipX = pose.worldX + Math.cos(pose.worldRotation * rad) * length * pose.worldScaleX;
      const tipY = pose.worldY + Math.sin(pose.worldRotation * rad) * length * pose.worldScaleY;
      const a = toPx(pose.worldX, pose.worldY);
      const b = toPx(tipX, tipY);
      const isRoot = bone !== undefined && bone.parentId === null;
      ctx.strokeStyle = isRoot ? '#ff6680' : '#3b82f6';
      ctx.lineWidth = isRoot ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.stroke();
      ctx.fillStyle = isRoot ? '#ff6680' : '#3b82f6';
      ctx.beginPath();
      ctx.arc(a.px, a.py, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30,41,59,0.75)';
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillText(pose.boneName, a.px + 6, a.py - 5);
    }

    // v2 蒙皮部件轮廓（加分预览）：虚线框示意部件造型跟随骨骼位姿（取第一个绑定对象的造型表）
    const docNow = docRef.current;
    const skelParts = skeleton.parts ?? [];
    if (skelParts.length > 0 && docNow !== null) {
      const boundNode = (skeleton.bindings ?? [])
        .map((binding) => docNow.nodes[binding.nodeId])
        .find((n): n is ObjectNode => n !== undefined && isObjectNode(n));
      for (const part of skelParts) {
        const pose = poses.find((p) => p.boneId === part.boneId);
        if (pose === undefined) continue;
        const world = partWorldTransform(pose, part.offset);
        const costume =
          boundNode === undefined
            ? undefined
            : boundNode.costumes[Math.min(Math.max(part.costumeIndex, 0), Math.max(0, boundNode.costumes.length - 1))];
        const w = (costume?.width ?? 24) * world.scaleX;
        const h = (costume?.height ?? 24) * world.scaleY;
        const corner = toPx(world.x, world.y);
        ctx.save();
        ctx.translate(corner.px, corner.py);
        ctx.rotate(world.rotation * rad);
        ctx.strokeStyle = 'rgba(255,102,128,0.8)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(-w / 2, -h / 2, w, h);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,102,128,0.9)';
        ctx.font = '9px system-ui, sans-serif';
        ctx.fillText(part.name, 3, -3);
        ctx.restore();
      }
    }
  }, []);

  useEffect(() => {
    drawPreview(playheadRef.current);
  }, [drawPreview, data, clip]);

  // ---------- 播放控制（局部 rAF，预览不落文档） ----------

  const stopPlayback = useCallback((): void => {
    playingRef.current = false;
    setPlaying(false);
    if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const startPlayback = useCallback((): void => {
    if (playingRef.current) return;
    const currentClip = clipRef.current;
    if (currentClip === null || currentClip === undefined) return;
    if (playheadRef.current >= currentClip.durationMs) playheadRef.current = 0;
    playingRef.current = true;
    setPlaying(true);
    lastTsRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const loop = (ts: number): void => {
      if (!playingRef.current) return;
      const dt = Math.max(0, ts - lastTsRef.current);
      lastTsRef.current = ts;
      const activeClip = clipRef.current;
      if (activeClip !== null && activeClip !== undefined) {
        let t = playheadRef.current + dt;
        if (t >= activeClip.durationMs) {
          if (activeClip.loop) t %= activeClip.durationMs;
          else {
            t = activeClip.durationMs;
            playheadRef.current = t;
            timelineRef.current?.seek(t);
            drawPreview(t);
            setDisplayMs(Math.round(t));
            stopPlayback();
            return;
          }
        }
        playheadRef.current = t;
        timelineRef.current?.seek(t);
        drawPreview(t);
        setDisplayMs(Math.round(t));
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [drawPreview, stopPlayback]);

  useEffect(() => {
    return () => {
      playingRef.current = false;
      if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onSeek = useCallback(
    (ms: number): void => {
      playheadRef.current = ms;
      timelineRef.current?.seek(ms);
      drawPreview(ms);
      setDisplayMs(Math.round(ms));
      setPlayheadMs(ms);
    },
    [drawPreview],
  );

  // ---------- 资产操作 ----------

  const withDraftData = (label: string, mutate: (draftData: SkeletonData) => void): void => {
    if (apply === undefined || asset === undefined || data === null) return;
    apply(label, (draft: ProjectDoc) => {
      const target = draft.animations[asset.id];
      if (target === undefined) return;
      const draftData = asSkeletonData(target.data);
      if (draftData === null) return;
      mutate(draftData);
      target.data = draftData;
    });
  };

  /** v2 蒙皮字段（parts/bindings）编辑：先补齐可选数组，/1 资产首编辑即升格 /2 */
  const withDraftV2 = (label: string, mutate: (draftData: SkeletonData) => void): void => {
    if (apply === undefined || asset === undefined || data === null) return;
    apply(label, (draft: ProjectDoc) => {
      const target = draft.animations[asset.id];
      if (target === undefined) return;
      const draftData = asSkeletonData(target.data);
      if (draftData === null) return;
      if (draftData.parts === undefined) draftData.parts = [];
      if (draftData.bindings === undefined) draftData.bindings = [];
      mutate(draftData);
      target.data = draftData;
      if (target.format === SKELETON_FORMAT_V1) target.format = SKELETON_FORMAT;
    });
  };

  const createAsset = (): void => {
    if (apply === undefined || doc === null) return;
    const assetId = makeAnimationId();
    apply('新建动画', (draft) => {
      addAnimation(draft, {
        id: assetId,
        name: `动画${Object.values(draft.animations).filter((a) => a.format === SKELETON_FORMAT).length + 1}`,
        format: SKELETON_FORMAT,
        data: createDefaultSkeleton(),
      });
    });
    setSelectedAssetId(assetId);
    setSelectedClipId(null);
    setSelectedKey(null);
    onSeek(0);
  };

  const duplicateAsset = (): void => {
    if (apply === undefined || asset === undefined || data === null) return;
    const assetId = makeAnimationId();
    apply('复制动画', (draft) => {
      addAnimation(draft, {
        id: assetId,
        name: `${asset.name} 副本`,
        format: SKELETON_FORMAT,
        data: structuredClone(data),
      });
    });
    setSelectedAssetId(assetId);
  };

  const deleteAsset = (): void => {
    if (apply === undefined || asset === undefined) return;
    apply('删除动画', (draft) => {
      removeAnimation(draft, asset.id);
    });
    setSelectedAssetId(null);
    setSelectedClipId(null);
    setSelectedKey(null);
  };

  const exportAsset = (): void => {
    if (asset === undefined || data === null) return;
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${asset.name || 'animation'}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      pushToast?.(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const importAsset = (file: File): void => {
    if (apply === undefined) return;
    void file
      .text()
      .then((text) => {
        const parsed: unknown = JSON.parse(text);
        const errors = validateSkeleton(parsed);
        if (errors.length > 0) {
          pushToast?.(`导入失败：${errors[0] ?? ''}${errors.length > 1 ? `（共 ${errors.length} 处问题）` : ''}`, 'error');
          return;
        }
        const assetId = makeAnimationId();
        const skeleton = parsed as SkeletonData;
        apply('导入动画', (draft) => {
          addAnimation(draft, {
            id: assetId,
            name: file.name.replace(/\.[^.]+$/, '') || '导入动画',
            format: SKELETON_FORMAT,
            data: skeleton,
          });
        });
        setSelectedAssetId(assetId);
        setSelectedClipId(null);
        setSelectedKey(null);
      })
      .catch((err: unknown) => {
        pushToast?.(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      });
  };

  // ---------- 片段操作 ----------

  const createClip = (): void => {
    if (data === null) return;
    const clipId = makeClipId();
    withDraftData('新建片段', (d) => {
      d.clips.push({ id: clipId, name: `片段${d.clips.length + 1}`, durationMs: 1000, loop: true, tracks: [] });
    });
    setSelectedClipId(clipId);
    setSelectedKey(null);
  };

  const deleteClip = (): void => {
    if (data === null || clip === undefined) return;
    withDraftData('删除片段', (d) => {
      d.clips = d.clips.filter((c) => c.id !== clip.id);
      d.states = d.states.filter((s) => s.clipId !== clip.id);
    });
    setSelectedClipId(null);
    setSelectedKey(null);
  };

  // ---------- 时间线编辑（apply 落档） ----------

  const commitKeyTime = (boneId: string, index: number, tMs: number): void => {
    withDraftData('调整动画关键帧', (d) => {
      const targetClip = d.clips.find((c) => c.id === clip?.id);
      const track = targetClip?.tracks.find((tr) => tr.boneId === boneId);
      const key = track?.keys[index];
      if (targetClip === undefined || track === undefined || key === undefined) return;
      key.t = Math.min(Math.max(Math.round(tMs), 0), Math.max(1, targetClip.durationMs));
    });
    onSeek(tMs);
  };

  const insertKey = (boneId: string, tMs: number): void => {
    if (clip === undefined) return;
    let newLength = 0;
    withDraftData('添加关键帧', (d) => {
      const targetClip = d.clips.find((c) => c.id === clip.id);
      if (targetClip === undefined) return;
      let track = targetClip.tracks.find((tr) => tr.boneId === boneId);
      if (track === undefined) {
        track = { boneId, keys: [] };
        targetClip.tracks.push(track);
      }
      // 新关键帧取当前采样 pose（与既有动画连续）
      const sampled = sampleTrack(track.keys, tMs);
      track.keys.push({ t: tMs, x: sampled.x, y: sampled.y, rotation: sampled.rotation, scaleX: sampled.scaleX, scaleY: sampled.scaleY, easing: 'linear' });
      newLength = track.keys.length;
    });
    setSelectedKey({ boneId, index: newLength - 1 });
    setSelectedBoneId(boneId);
    onSeek(tMs);
  };

  const deleteKey = (sel: KeySelection): void => {
    withDraftData('删除关键帧', (d) => {
      const track = d.clips.find((c) => c.id === clip?.id)?.tracks.find((tr) => tr.boneId === sel.boneId);
      if (track === undefined) return;
      track.keys.splice(sel.index, 1);
    });
    setSelectedKey(null);
  };

  const editKey = (field: 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY' | 'easing' | 't', value: number | string): void => {
    if (selectedKey === null) return;
    withDraftData('编辑关键帧', (d) => {
      const track = d.clips.find((c) => c.id === clip?.id)?.tracks.find((tr) => tr.boneId === selectedKey.boneId);
      const key = track?.keys[selectedKey.index];
      if (key === undefined) return;
      if (field === 'easing') key.easing = value as BoneKeyframe['easing'];
      else if (field === 't') key.t = Math.min(Math.max(value as number, 0), Math.max(1, clip?.durationMs ?? 1));
      else key[field] = value as number;
    });
    if (field === 't') onSeek(value as number);
    else drawPreview(playheadRef.current);
  };

  // ---------- 未接入宿主 / 空态 ----------

  if (ui === null || ui === undefined || doc === null) {
    return (
      <EmptyState
        icon="animation"
        title="动画模块未接入编辑器"
        description="宿主尚未注入编辑器能力（registerUi 未调用或未打开项目）。"
      />
    );
  }
  if (assets.length === 0) {
    return (
      <EmptyState
        icon="animation"
        title="还没有骨骼动画"
        description="新建一个动画资产开始编辑：示例骨架（root → arm → hand）会自动创建。"
        action={
          <Button variant="primary" onClick={createAsset}>
            新建动画
          </Button>
        }
      />
    );
  }

  const selectedTrack = clip?.tracks.find((tr) => tr.boneId === (selectedKey?.boneId ?? selectedBoneId));
  const selectedKeyData =
    selectedKey !== null && selectedTrack !== undefined ? selectedTrack.keys[selectedKey.index] : undefined;

  return (
    <div className="ff-anim">
      <div className="ff-anim__bar">
        <span className="ff-anim__title">
          动画 · {asset?.name ?? ''}
          {dataErrors.length > 0 ? (
            <Badge variant="warning">数据有 {dataErrors.length} 处问题</Badge>
          ) : null}
        </span>
        <IconButton icon="plus" label="新建动画资产" size="sm" onClick={createAsset} />
        <IconButton icon="file" label="复制动画资产" size="sm" onClick={duplicateAsset} disabled={asset === undefined} />
        <IconButton icon="trash" label="删除动画资产" size="sm" variant="danger" onClick={deleteAsset} disabled={asset === undefined} />
        <IconButton icon="compress" label="导入 .json" size="sm" onClick={() => importInputRef.current?.click()} />
        <IconButton icon="export" label="导出 .json" size="sm" onClick={exportAsset} disabled={asset === undefined} />
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="ff-visually-hidden"
          aria-label="导入动画 JSON 文件"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file !== undefined) importAsset(file);
          }}
        />
      </div>

      {dataErrors.length > 0 ? (
        <div className="ff-anim__bar" style={{ borderBottom: '1px solid var(--ff-border)' }}>
          <span className="ff-anim__hint">{dataErrors.slice(0, 3).join('；')}</span>
        </div>
      ) : null}

      <div className="ff-anim__body">
        {/* 左：资产列表 */}
        <div className="ff-anim__col ff-anim__col--left">
          <div className="ff-anim__col-scroll">
            <h4 className="ff-anim__section-title">动画资产（{assets.length}）</h4>
            <ul className="ff-anim__list">
              {assets.map((a) => (
                <li
                  key={a.id}
                  className={`ff-anim__item${a.id === asset?.id ? ' ff-anim__item--selected' : ''}`}
                  onClick={() => {
                    setSelectedAssetId(a.id);
                    setSelectedClipId(null);
                    setSelectedKey(null);
                    onSeek(0);
                  }}
                >
                  <span className="ff-anim__item-name">{a.name}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 中：预览 + 时间线 */}
        <div className="ff-anim__col">
          <div className="ff-anim__bar">
            <Select
              value={clip?.id ?? ''}
              options={(data?.clips ?? []).map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v) => {
                setSelectedClipId(v);
                setSelectedKey(null);
                onSeek(0);
              }}
              aria-label="选择片段"
            />
            <IconButton icon="plus" label="新建片段" size="sm" onClick={createClip} />
            <IconButton icon="trash" label="删除片段" size="sm" variant="danger" onClick={deleteClip} disabled={clip === undefined} />
            <span style={{ flex: 1 }} />
            <span className="ff-anim__hint">{(displayMs / 1000).toFixed(2)}s / {((clip?.durationMs ?? 0) / 1000).toFixed(2)}s</span>
            {playing ? (
              <IconButton icon="stop" label="停止预览" size="sm" onClick={stopPlayback} />
            ) : (
              <IconButton icon="play" label="播放预览" size="sm" onClick={startPlayback} />
            )}
          </div>
          <canvas ref={previewCanvasRef} className="ff-anim__preview" height={150} aria-label="骨架预览" />
          <div className="ff-anim__timeline">
            {clip !== undefined && data !== null ? (
              <TimelineCanvas
                ref={timelineRef}
                skeleton={data}
                clip={clip}
                playheadMs={playheadMs}
                selectedBoneId={selectedBoneId}
                selectedKey={selectedKey}
                onSeek={onSeek}
                onSelectBone={(boneId) => setSelectedBoneId(boneId)}
                onSelectKey={(sel) => setSelectedKey(sel)}
                onCommitKeyTime={commitKeyTime}
                onInsertKey={insertKey}
                onDeleteKey={deleteKey}
              />
            ) : (
              <EmptyState icon="animation" title="没有片段" description="先在上方新建一个片段。" />
            )}
          </div>
        </div>

        {/* 右：检查器 */}
        <div className="ff-anim__col ff-anim__col--right">
          <KeyframeInspector
            keyData={selectedKeyData}
            durationMs={clip?.durationMs ?? 1000}
            onEdit={editKey}
          />
          <ClipInspector
            clip={clip}
            onEdit={(field, value) => {
              withDraftData('编辑片段', (d) => {
                const target = d.clips.find((c) => c.id === clip?.id);
                if (target === undefined) return;
                if (field === 'name') target.name = String(value);
                else if (field === 'durationMs') {
                  // 缩短时长时夹取越界关键帧，保持数据自洽
                  target.durationMs = Math.max(1, Math.round(value as number));
                  for (const track of target.tracks) {
                    for (const k of track.keys) k.t = Math.min(k.t, target.durationMs);
                  }
                } else if (field === 'loop') target.loop = value as boolean;
              });
            }}
          />
          <StateMachineEditor data={data} onEdit={(label, mutate) => withDraftData(label, mutate)} />
          <BoneTree data={data} selectedBoneId={selectedBoneId} onSelect={setSelectedBoneId} onEdit={(label, mutate) => withDraftData(label, mutate)} />
          <PartsBindingsEditor data={data} doc={doc} onEdit={withDraftV2} />
        </div>
      </div>
    </div>
  );
}

// ---------- 检查器：关键帧 ----------

function KeyframeInspector({
  keyData,
  durationMs,
  onEdit,
}: {
  keyData: BoneKeyframe | undefined;
  durationMs: number;
  onEdit(field: 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY' | 'easing' | 't', value: number | string): void;
}): ReactNode {
  return (
    <section className="ff-anim__section">
      <h4 className="ff-anim__section-title">关键帧</h4>
      {keyData === undefined ? (
        <p className="ff-anim__hint">双击时间线上的菱形（或双击空轨道新建）后在此编辑数值与缓动。</p>
      ) : (
        <>
          <NumberField label="时间 t（毫秒）" value={keyData.t} min={0} max={durationMs} step={10} onChange={(v) => onEdit('t', v)} />
          <div className="ff-anim__grid2">
            <NumberField label="x 偏移" value={keyData.x ?? 0} step={1} onChange={(v) => onEdit('x', v)} />
            <NumberField label="y 偏移" value={keyData.y ?? 0} step={1} onChange={(v) => onEdit('y', v)} />
            <NumberField label="旋转偏移（度）" value={keyData.rotation ?? 0} step={1} unit="°" onChange={(v) => onEdit('rotation', v)} />
            <NumberField label="横向缩放" value={keyData.scaleX ?? 1} step={0.05} onChange={(v) => onEdit('scaleX', v)} />
            <NumberField label="纵向缩放" value={keyData.scaleY ?? 1} step={0.05} onChange={(v) => onEdit('scaleY', v)} />
          </div>
          <Select
            label="缓动（进入该关键帧）"
            value={keyData.easing}
            options={[
              { value: 'linear', label: '线性 linear' },
              { value: 'easeIn', label: '缓入 easeIn' },
              { value: 'easeOut', label: '缓出 easeOut' },
              { value: 'easeInOut', label: '缓入缓出 easeInOut' },
              { value: 'spring', label: '弹簧 spring（衰减振荡）' },
            ]}
            onChange={(v) => onEdit('easing', v)}
          />
        </>
      )}
    </section>
  );
}

// ---------- 检查器：片段属性 ----------

function ClipInspector({
  clip,
  onEdit,
}: {
  clip: AnimationClip | undefined;
  onEdit(field: 'name' | 'durationMs' | 'loop', value: number | string | boolean): void;
}): ReactNode {
  if (clip === undefined) return null;
  return (
    <section className="ff-anim__section">
      <h4 className="ff-anim__section-title">片段属性</h4>
      <TextField label="片段名" value={clip.name} onChange={(v) => onEdit('name', v)} />
      <NumberField
        label="时长（毫秒）"
        value={clip.durationMs}
        min={1}
        step={100}
        onChange={(v) => {
          onEdit('durationMs', v);
        }}
      />
      <Checkbox label="循环播放" checked={clip.loop} onChange={(v) => onEdit('loop', v)} />
    </section>
  );
}

// ---------- 检查器：状态机 ----------

interface DraftMutate {
  (label: string, mutate: (draftData: SkeletonData) => void): void;
}

function StateMachineEditor({ data, onEdit }: { data: SkeletonData | null; onEdit: DraftMutate }): ReactNode {
  const [openStateId, setOpenStateId] = useState<string | null>(null);
  if (data === null) return null;
  const toggle = (stateId: string): void => {
    setOpenStateId(openStateId === stateId ? null : stateId);
  };
  return (
    <section className="ff-anim__section">
      <div className="ff-anim__row">
        <h4 className="ff-anim__section-title" style={{ flex: 1 }}>状态机（{data.states.length}）</h4>
        <IconButton
          icon="plus"
          label="新建状态"
          size="sm"
          onClick={() => {
            const stateId = makeStateId();
            onEdit('新建动画状态', (d) => {
              d.states.push({
                id: stateId,
                name: `状态${d.states.length + 1}`,
                clipId: d.clips[0]?.id ?? '',
                speed: 1,
                transitions: [],
              });
              if (d.initialStateId === null) d.initialStateId = stateId;
            });
            setOpenStateId(stateId);
          }}
        />
      </div>
      <Select
        label="初始状态"
        value={data.initialStateId ?? ''}
        options={[{ value: '', label: '（无）' }, ...data.states.map((s) => ({ value: s.id, label: s.name }))]}
        onChange={(v) => {
          onEdit('设置初始状态', (d) => {
            d.initialStateId = v === '' ? null : v;
          });
        }}
      />
      <div className="ff-anim__list">
        {data.states.map((state) => (
          <StateCard
            key={state.id}
            state={state}
            data={data}
            expanded={openStateId === state.id}
            onToggle={() => toggle(state.id)}
            onEdit={onEdit}
          />
        ))}
      </div>
    </section>
  );
}

function StateCard({
  state,
  data,
  expanded,
  onToggle,
  onEdit,
}: {
  state: AnimationState;
  data: SkeletonData;
  expanded: boolean;
  onToggle(): void;
  onEdit: DraftMutate;
}): ReactNode {
  const isInitial = data.initialStateId === state.id;
  const patchState = (label: string, mutate: (s: AnimationState) => void): void => {
    onEdit(label, (d) => {
      const target = d.states.find((s) => s.id === state.id);
      if (target !== undefined) mutate(target);
    });
  };
  return (
    <div className={`ff-anim__state-card${expanded ? ' ff-anim__state-card--selected' : ''}`}>
      <div className="ff-anim__state-head" onClick={onToggle}>
        <span className="ff-anim__state-name">
          {state.name}
          {isInitial ? '（初始）' : ''}
        </span>
        <IconButton icon="trash" label={`删除状态 ${state.name}`} size="sm" variant="danger" onClick={(e) => {
          e.stopPropagation();
          onEdit('删除动画状态', (d) => {
            d.states = d.states.filter((s) => s.id !== state.id);
            for (const s of d.states) s.transitions = s.transitions.filter((tr) => tr.toStateId !== state.id);
            if (d.initialStateId === state.id) d.initialStateId = d.states[0]?.id ?? null;
          });
        }} />
        <IconButton icon={expanded ? 'chevronDown' : 'chevronRight'} label={expanded ? '收起' : '展开'} size="sm" onClick={(e) => { e.stopPropagation(); onToggle(); }} />
      </div>
      {expanded ? (
        <>
          <TextField
            label="状态名"
            value={state.name}
            onChange={(v) => patchState('重命名状态', (s) => { s.name = v; })}
          />
          <Select
            label="片段"
            value={state.clipId}
            options={data.clips.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(v) => patchState('设置状态片段', (s) => { s.clipId = v; })}
          />
          <NumberField
            label="倍速"
            value={state.speed}
            min={0.1}
            step={0.1}
            onChange={(v) => patchState('设置状态倍速', (s) => { s.speed = v; })}
          />
          <div className="ff-anim__row">
            <span className="ff-anim__section-title">转移（{state.transitions.length}）</span>
            <span style={{ flex: 1 }} />
            <IconButton
              icon="plus"
              label="添加转移"
              size="sm"
              onClick={() => {
                patchState('添加转移', (s) => {
                  const to = data.states.find((other) => other.id !== state.id);
                  if (to !== undefined) s.transitions.push({ toStateId: to.id, when: '完成' });
                });
              }}
            />
          </div>
          {state.transitions.map((tr, ti) => (
            <TransitionEditor
              key={ti}
              transition={tr}
              data={data}
              state={state}
              onChange={(label, mutate) =>
                patchState(label, (s) => {
                  const target = s.transitions[ti];
                  if (target !== undefined) mutate(target);
                })
              }
              onDelete={() => patchState('删除转移', (s) => { s.transitions.splice(ti, 1); })}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

function TransitionEditor({
  transition,
  data,
  state,
  onChange,
  onDelete,
}: {
  transition: AnimationState['transitions'][number];
  data: SkeletonData;
  state: AnimationState;
  onChange(label: string, mutate: (tr: AnimationState['transitions'][number]) => void): void;
  onDelete(): void;
}): ReactNode {
  const parts = parseWhen(transition.when);
  const setParts = (next: WhenParts): void => {
    onChange('编辑转移条件', (tr) => {
      tr.when = composeWhen(next);
    });
  };
  return (
    <div className="ff-anim__transition">
      <span className="ff-anim__transition-arrow">→</span>
      <Select
        value={transition.toStateId}
        options={data.states.filter((s) => s.id !== state.id).map((s) => ({ value: s.id, label: s.name }))}
        onChange={(v) => onChange('编辑转移目标', (tr) => { tr.toStateId = v; })}
        aria-label="转移目标状态"
      />
      <Select
        value={parts.kind}
        options={[
          { value: '消息', label: '消息' },
          { value: '完成', label: '完成' },
          { value: '变量', label: '变量' },
        ]}
        onChange={(v) =>
          setParts({ ...parts, kind: v as WhenParts['kind'] })
        }
        aria-label="条件类型"
      />
      {parts.kind === '消息' ? (
        <TextField
          value={parts.name}
          placeholder="信号名"
          aria-label="信号名"
          onChange={(v) => setParts({ ...parts, name: v })}
        />
      ) : null}
      {parts.kind === '变量' ? (
        <>
          <TextField
            value={parts.name}
            placeholder="变量名"
            aria-label="变量名"
            onChange={(v) => setParts({ ...parts, name: v })}
          />
          <Select
            value={parts.op}
            options={[
              { value: '>', label: '>' },
              { value: '<', label: '<' },
            ]}
            onChange={(v) => setParts({ ...parts, op: v as '>' | '<' })}
            aria-label="比较方向"
          />
          <NumberField label="阈值" value={parts.threshold} step={1} onChange={(v) => setParts({ ...parts, threshold: v })} />
        </>
      ) : null}
      <NumberField
        label="exitTime"
        value={transition.exitTime ?? 0}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => onChange('编辑转移 exitTime', (tr) => { tr.exitTime = v; })}
      />
      <IconButton icon="trash" label="删除转移" size="sm" variant="danger" onClick={onDelete} />
    </div>
  );
}

// ---------- 检查器：骨架树 ----------

function BoneTree({
  data,
  selectedBoneId,
  onSelect,
  onEdit,
}: {
  data: SkeletonData | null;
  selectedBoneId: string | null;
  onSelect(id: string | null): void;
  onEdit: DraftMutate;
}): ReactNode {
  if (data === null) return null;
  const byId = new Map(data.bones.map((b) => [b.id, b]));
  const depth = (boneId: string): number => {
    let d = 0;
    let cursor = byId.get(boneId)?.parentId ?? null;
    const guard = new Set<string>([boneId]);
    while (cursor !== null && !guard.has(cursor)) {
      guard.add(cursor);
      d += 1;
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return d;
  };
  const selectedBone = selectedBoneId !== null ? byId.get(selectedBoneId) : undefined;
  // 可作父级的骨骼：自身及其后代之外
  const descendants = (boneId: string): Set<string> => {
    const out = new Set<string>([boneId]);
    for (const bone of data.bones) {
      let cursor = bone.parentId;
      const guard = new Set<string>();
      while (cursor !== null && !guard.has(cursor)) {
        guard.add(cursor);
        if (out.has(cursor)) {
          out.add(bone.id);
          break;
        }
        cursor = byId.get(cursor)?.parentId ?? null;
      }
    }
    return out;
  };
  const forbidden = selectedBone === undefined ? new Set<string>() : descendants(selectedBone.id);
  const parentOptions = [
    { value: '', label: '（根骨）' },
    ...data.bones.filter((b) => !forbidden.has(b.id)).map((b) => ({ value: b.id, label: `${'· '.repeat(depth(b.id))}${b.name}` })),
  ];
  return (
    <section className="ff-anim__section">
      <div className="ff-anim__row">
        <h4 className="ff-anim__section-title" style={{ flex: 1 }}>骨架（{data.bones.length} 骨）</h4>
        <IconButton
          icon="plus"
          label="新建骨骼"
          size="sm"
          onClick={() => {
            const boneId = makeBoneId();
            onEdit('新建骨骼', (d) => {
              d.bones.push({
                id: boneId,
                name: `骨骼${d.bones.length + 1}`,
                parentId: selectedBoneId ?? null,
                x: 0,
                y: 40,
                rotation: 0,
                length: 40,
              });
            });
            onSelect(boneId);
          }}
        />
      </div>
      <ul className="ff-anim__list">
        {data.bones.map((bone) => (
          <li
            key={bone.id}
            className={`ff-anim__bone-row${bone.id === selectedBoneId ? ' ff-anim__bone-row--selected' : ''}`}
            style={{ paddingLeft: 8 + depth(bone.id) * 12 }}
            onClick={() => onSelect(bone.id)}
          >
            <span className="ff-anim__item-name">{bone.name}</span>
            <IconButton
              icon="trash"
              label={`删除骨骼 ${bone.name}`}
              size="sm"
              variant="danger"
              onClick={(e) => {
                e.stopPropagation();
                onEdit('删除骨骼', (d) => {
                  const parentId = d.bones.find((b) => b.id === bone.id)?.parentId ?? null;
                  d.bones = d.bones.filter((b) => b.id !== bone.id);
                  for (const b of d.bones) if (b.parentId === bone.id) b.parentId = parentId;
                  for (const c of d.clips) c.tracks = c.tracks.filter((tr) => tr.boneId !== bone.id);
                  // v2：同步移除挂在该骨骼上的蒙皮部件
                  if (d.parts !== undefined) d.parts = d.parts.filter((p) => p.boneId !== bone.id);
                });
                if (selectedBoneId === bone.id) onSelect(null);
              }}
            />
          </li>
        ))}
      </ul>
      {selectedBone !== undefined ? (
        <>
          <TextField
            label="骨骼名"
            value={selectedBone.name}
            onChange={(v) =>
              onEdit('重命名骨骼', (d) => {
                const b = d.bones.find((x) => x.id === selectedBone.id);
                if (b !== undefined) b.name = v;
              })
            }
          />
          <Select
            label="父骨骼"
            value={selectedBone.parentId ?? ''}
            options={parentOptions}
            onChange={(v) =>
              onEdit('设置父骨骼', (d) => {
                const b = d.bones.find((x) => x.id === selectedBone.id);
                if (b !== undefined) b.parentId = v === '' ? null : v;
              })
            }
          />
          <div className="ff-anim__grid2">
            <NumberField label="初始 x" value={selectedBone.x} step={1} onChange={(v) => onEdit('调整骨骼', (d) => { const b = d.bones.find((x) => x.id === selectedBone.id); if (b !== undefined) b.x = v; })} />
            <NumberField label="初始 y" value={selectedBone.y} step={1} onChange={(v) => onEdit('调整骨骼', (d) => { const b = d.bones.find((x) => x.id === selectedBone.id); if (b !== undefined) b.y = v; })} />
            <NumberField label="初始旋转（度）" value={selectedBone.rotation} step={1} unit="°" onChange={(v) => onEdit('调整骨骼', (d) => { const b = d.bones.find((x) => x.id === selectedBone.id); if (b !== undefined) b.rotation = v; })} />
            <NumberField label="长度" value={selectedBone.length} min={0} step={1} onChange={(v) => onEdit('调整骨骼', (d) => { const b = d.bones.find((x) => x.id === selectedBone.id); if (b !== undefined) b.length = v; })} />
          </div>
        </>
      ) : (
        <p className="ff-anim__hint">选择骨骼编辑初始变换；骨骼是静态骨架（相对父级），关键帧偏移在时间线编辑。</p>
      )}
    </section>
  );
}

// ---------- 检查器：部件与绑定（v2 蒙皮） ----------

function PartsBindingsEditor({
  data,
  doc,
  onEdit,
}: {
  data: SkeletonData | null;
  doc: ProjectDoc;
  onEdit: DraftMutate;
}): ReactNode {
  const [openPartId, setOpenPartId] = useState<string | null>(null);
  if (data === null) return null;
  const bindings = data.bindings ?? [];
  const parts = data.parts ?? [];
  const objectNodes = Object.values(doc.nodes).filter(isObjectNode);
  const boundNodeOf = (nodeId: string): ObjectNode | undefined => {
    const node = doc.nodes[nodeId];
    return node !== undefined && isObjectNode(node) ? node : undefined;
  };
  // 造型下拉的数据源：第一个有效绑定对象的造型表（多绑定时部件造型索引按对象各自夹取）
  const costumeSource = bindings.map((b) => boundNodeOf(b.nodeId)).find((n): n is ObjectNode => n !== undefined);
  const unboundOptions = objectNodes
    .filter((n) => !bindings.some((b) => b.nodeId === n.id))
    .map((n) => ({ value: n.id, label: n.name }));

  const patchPart = (index: number, label: string, mutate: (part: SkeletonPart) => void): void => {
    onEdit(label, (d) => {
      const target = (d.parts ?? [])[index];
      if (target !== undefined) mutate(target);
    });
  };

  return (
    <section className="ff-anim__section">
      <h4 className="ff-anim__section-title">部件与绑定</h4>

      {/* 绑定对象 */}
      <Select
        label="绑定对象"
        value=""
        options={[{ value: '', label: bindings.length === 0 ? '（选择对象添加绑定）' : '（添加绑定…）' }, ...unboundOptions]}
        onChange={(v) => {
          if (v === '') return;
          onEdit('添加骨架绑定', (d) => {
            if ((d.bindings ?? []).some((b) => b.nodeId === v)) return;
            (d.bindings ?? []).push({ nodeId: v });
          });
        }}
        aria-label="添加骨架绑定"
      />
      {bindings.length === 0 ? (
        <p className="ff-anim__hint">未绑定对象：绑定后对象在舞台按部件蒙皮渲染（未播放时显示默认位姿）。</p>
      ) : (
        <ul className="ff-anim__list">
          {bindings.map((binding, i) => {
            const node = boundNodeOf(binding.nodeId);
            return (
              <li key={`${binding.nodeId}:${i}`} className="ff-anim__bone-row">
                <span className="ff-anim__item-name">
                  {node !== undefined ? node.name : `未知节点 ${binding.nodeId}`}
                </span>
                <IconButton
                  icon="trash"
                  label="移除绑定"
                  size="sm"
                  variant="danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit('移除骨架绑定', (d) => {
                      d.bindings = (d.bindings ?? []).filter((_, j) => j !== i);
                    });
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}

      {/* 部件表 */}
      <div className="ff-anim__row">
        <h4 className="ff-anim__section-title" style={{ flex: 1 }}>部件（{parts.length}）</h4>
        <IconButton
          icon="plus"
          label="添加部件"
          size="sm"
          onClick={() => {
            const partId = makePartId();
            onEdit('添加蒙皮部件', (d) => {
              (d.parts ?? []).push({
                id: partId,
                name: `部件${(d.parts ?? []).length + 1}`,
                costumeIndex: 0,
                boneId: d.bones[0]?.id ?? '',
                offset: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
              });
            });
            setOpenPartId(partId);
          }}
        />
      </div>
      {parts.length === 0 ? (
        <p className="ff-anim__hint">
          部件 = 对象造型表的某个造型绑定到骨骼：世界变换 = 骨骼位姿 × 部件偏移；播放与静止都按部件绘制。
        </p>
      ) : null}
      {parts.map((part, i) => (
        <div key={part.id} className={`ff-anim__state-card${openPartId === part.id ? ' ff-anim__state-card--selected' : ''}`}>
          <div className="ff-anim__state-head" onClick={() => setOpenPartId(openPartId === part.id ? null : part.id)}>
            <span className="ff-anim__state-name">
              {part.name}
              <span className="ff-anim__hint" style={{ marginLeft: 6 }}>
                {data.bones.find((b) => b.id === part.boneId)?.name ?? part.boneId}
              </span>
            </span>
            <IconButton icon="trash" label={`删除部件 ${part.name}`} size="sm" variant="danger" onClick={(e) => {
              e.stopPropagation();
              onEdit('删除蒙皮部件', (d) => {
                d.parts = (d.parts ?? []).filter((_, j) => j !== i);
              });
            }} />
            <IconButton
              icon={openPartId === part.id ? 'chevronDown' : 'chevronRight'}
              label={openPartId === part.id ? '收起' : '展开'}
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenPartId(openPartId === part.id ? null : part.id);
              }}
            />
          </div>
          {openPartId === part.id ? (
            <>
              <TextField label="部件名" value={part.name} onChange={(v) => patchPart(i, '重命名部件', (p) => { p.name = v; })} />
              {costumeSource !== undefined && costumeSource.costumes.length > 0 ? (
                <Select
                  label={`造型（${costumeSource.name} 的造型表）`}
                  value={String(part.costumeIndex)}
                  options={[
                    ...costumeSource.costumes.map((c, idx) => ({ value: String(idx), label: `${idx + 1} · ${c.name}` })),
                    ...(part.costumeIndex >= costumeSource.costumes.length
                      ? [{ value: String(part.costumeIndex), label: `第 ${part.costumeIndex + 1} 个（超出造型表，运行时夹取）` }]
                      : []),
                  ]}
                  onChange={(v) => patchPart(i, '设置部件造型', (p) => { p.costumeIndex = Math.max(0, Math.round(Number(v))); })}
                />
              ) : (
                <NumberField
                  label="造型序号"
                  value={part.costumeIndex}
                  min={0}
                  step={1}
                  onChange={(v) => patchPart(i, '设置部件造型', (p) => { p.costumeIndex = Math.max(0, Math.round(v)); })}
                />
              )}
              <Select
                label="绑定骨骼"
                value={part.boneId}
                options={data.bones.map((b) => ({ value: b.id, label: b.name }))}
                onChange={(v) => patchPart(i, '设置部件骨骼', (p) => { p.boneId = v; })}
              />
              <div className="ff-anim__grid2">
                <NumberField label="偏移 x" value={part.offset.x} step={1} onChange={(v) => patchPart(i, '调整部件偏移', (p) => { p.offset.x = v; })} />
                <NumberField label="偏移 y" value={part.offset.y} step={1} onChange={(v) => patchPart(i, '调整部件偏移', (p) => { p.offset.y = v; })} />
                <NumberField label="偏移旋转（度）" value={part.offset.rotation} step={1} unit="°" onChange={(v) => patchPart(i, '调整部件偏移', (p) => { p.offset.rotation = v; })} />
                <NumberField label="偏移横向缩放" value={part.offset.scaleX} step={0.05} onChange={(v) => patchPart(i, '调整部件偏移', (p) => { p.offset.scaleX = v; })} />
                <NumberField label="偏移纵向缩放" value={part.offset.scaleY} step={0.05} onChange={(v) => patchPart(i, '调整部件偏移', (p) => { p.offset.scaleY = v; })} />
              </div>
              <NumberField
                label="透明度（0..1，1 = 不透明）"
                value={part.alpha ?? 1}
                step={0.05}
                min={0}
                max={1}
                onChange={(v) => patchPart(i, '调整部件透明度', (p) => { p.alpha = v; })}
              />
            </>
          ) : null}
        </div>
      ))}
    </section>
  );
}

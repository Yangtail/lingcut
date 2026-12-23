import { useEffect, useState } from 'react';
import {
  deleteSkillApi, fetchManagedSkills, saveSkillApi, toggleSkillApi, type ManagedSkill,
} from '../api';
import { useStore } from '../store';
import { IconBook, IconCheck, IconPlus, IconTrash } from './Icons';

export function AppleSwitch({ on, onChange, label }: { on: boolean; onChange: () => void; label?: string }) {
  return (
    <button className={`apple-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={onChange} type="button">
      <span className="knob" />
    </button>
  );
}

export function SkillsManager() {
  const [list, setList] = useState<ManagedSkill[]>([]);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const setGlobalSkills = useStore((s) => s.setSkills);
  const showNotice = useStore((s) => s.showNotice);

  const refresh = async (selectAfter?: string) => {
    const all = await fetchManagedSkills();
    setList(all);
    setGlobalSkills(all.filter((s) => s.enabled).map(({ name, description }) => ({ name, description })));
    const target = selectAfter ?? (all.some((s) => s.name === selectedName) ? selectedName : all[0]?.name);
    if (target) selectItem(all.find((s) => s.name === target)!);
    return all;
  };

  const selectItem = (item: ManagedSkill) => {
    setIsCreating(false);
    setSelectedName(item.name);
    setName(item.name);
    setDesc(item.description);
    setBody(item.body);
    setConfirmDelete(false);
    setStatus(null);
  };

  useEffect(() => {
    refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCreate = () => {
    setIsCreating(true);
    setSelectedName(null);
    setName('');
    setDesc('');
    setBody('# 新 Skill 名称\n\n## 什么时候使用\n描述触发场景。\n\n## 标准工作流程\n1. 先了解当前时间轴与选中片段。\n2. 调用合适的工具或提交修改方案。\n3. 提醒用户查看变更预览。\n');
    setConfirmDelete(false);
    setStatus(null);
  };

  const onSave = async () => {
    try {
      await saveSkillApi(isCreating ? { name, description: desc, body } : { originalName: selectedName ?? undefined, description: desc, body });
      await refresh(isCreating ? name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') : selectedName ?? undefined);
      setIsCreating(false);
      setStatus('已保存，立即对模型生效');
      showNotice('Skill 已保存');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '保存失败');
    }
  };

  const onToggle = async (item: ManagedSkill) => {
    const res = await toggleSkillApi(item.name, !item.enabled);
    setList(res.skills);
    const fresh = res.skills.find((s) => s.name === item.name);
    if (fresh) setSelectedName(fresh.name);
    setGlobalSkills(res.skills.filter((s) => s.enabled).map(({ name, description }) => ({ name, description })));
    showNotice(`Skill「${item.name}」已${fresh?.enabled ? '启用' : '停用'}`);
  };

  const assetLib = list.find((s) => s.name === 'asset-library');

  return (
    <div className="skills-manager" data-testid="skills-manager">
      <div className="sm-header">
        <div>
          <h2>Skill 管理</h2>
          <p>Skill 是写给模型的“工作流程说明书”（Markdown 文件）。只有开启开关的 Skill 才会提供给模型按需读取。</p>
        </div>
        <button className="btn btn-primary" onClick={startCreate} data-testid="new-skill-btn"><IconPlus size={14} />新建 Skill</button>
      </div>

      {assetLib && !assetLib.enabled && (
        <div className="asset-skill-banner">
          <IconBook size={18} />
          <div>
            <b>素材助手 Skill（asset-library）当前未启用</b>
            <p>启用后，模型将能搜索你的个人素材库（贴纸、转场、音频、文字预设等），并把素材应用到时间轴或收藏草稿素材。</p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => onToggle(assetLib)} data-testid="enable-asset-skill-inline">启用</button>
        </div>
      )}

      <div className="sm-body">
        <aside className="sm-list glass-panel">
          {list.map((s) => (
            <div
              key={s.name}
              className={`sm-item ${!isCreating && selectedName === s.name ? 'active' : ''}`}
              onClick={() => selectItem(s)}
              data-testid={`skill-item-${s.name}`}
            >
              <div className="sm-item-top">
                <span className="sm-name">{s.name}</span>
                <AppleSwitch on={s.enabled} label={`启用 ${s.name}`} onChange={() => onToggle(s)} />
              </div>
              <p className="sm-desc">{s.description}</p>
              <span className="sm-badge">{s.builtin ? '内置' : '自定义'}</span>
            </div>
          ))}
        </aside>

        <section className="sm-detail glass-panel">
          <div className="sm-detail-head">
            <h3>{isCreating ? '新建自定义 Skill' : `编辑：${selectedName ?? ''}`}</h3>
            {!isCreating && selectedName && (
              <div className="sm-toggle-row">
                <span>对模型开放</span>
                <AppleSwitch on={list.find((x) => x.name === selectedName)?.enabled ?? true} onChange={() => {
                  const it = list.find((x) => x.name === selectedName);
                  if (it) onToggle(it);
                }} />
              </div>
            )}
          </div>

          {isCreating && (
            <label className="field-label">
              Skill 英文标识（小写字母/数字/短横线，如 my-vlog-sop）
              <input value={name} placeholder="my-vlog-sop" onChange={(e) => setName(e.target.value)} data-testid="skill-name-input" />
            </label>
          )}

          <label className="field-label">
            一句话描述（模型据此判断什么时候该读这个 Skill，写得越具体越准）
            <input value={desc} placeholder="当用户要求……时使用" onChange={(e) => setDesc(e.target.value)} />
          </label>

          <label className="field-label">
            正文内容（Markdown 格式：写工作流程、工具用法、避坑提醒）
            <textarea className="skill-body-editor" value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
          </label>

          <div className="sm-footer">
            <div className="sm-footer-left">
              <button className="btn btn-primary" onClick={onSave} data-testid="save-skill-btn">保存 Skill</button>
              {status && <span className={`sm-status ${status.includes('已保存') ? 'ok' : 'err'}`}>{status}</span>}
            </div>
            {!isCreating && selectedName && !list.find((x) => x.name === selectedName)?.builtin && (
              confirmDelete ? (
                <div className="inline-confirm">
                  <button className="btn btn-sm btn-danger" onClick={async () => {
                    await deleteSkillApi(selectedName);
                    setConfirmDelete(false);
                    setSelectedName(null);
                    await refresh();
                    showNotice('已删除自定义 Skill');
                  }}>确认删除</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => setConfirmDelete(false)}>取消</button>
                </div>
              ) : (
                <button className="btn btn-sm btn-secondary danger-text" onClick={() => setConfirmDelete(true)}><IconTrash size={13} />删除</button>
              )
            )}
            {!isCreating && selectedName && list.find((x) => x.name === selectedName)?.builtin && (
              <span className="sm-tip">内置 Skill 可编辑和停用，受保护不可删除</span>
            )}
            {!status?.includes('已保存') && isCreating && <span className="sm-tip"><IconCheck size={11} /> 保存后立即生效</span>}
          </div>
        </section>
      </div>
    </div>
  );
}

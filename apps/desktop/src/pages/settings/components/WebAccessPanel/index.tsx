import { useRequest } from 'ahooks';
import { App, Button, ConfigProvider, Input, InputNumber, Radio, Switch, Tabs } from 'antd';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchWebSettingsApi, testWebFetchApi, updateWebSettingsApi } from '@/services';
import type { WebSettingsView } from '@/services';

import { webPatch } from './draft';
import { SearchSettings } from './SearchSettings';
import useStyles from './styles';

/**
 * Web 访问设置面板。
 *
 * 真源在后端 settings.json；面板维护一份草稿，点「保存」后以后端返回为准。
 * 搜索服务单独提交，测试只读取已保存配置。
 */
export function WebAccessPanel() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const [form, setForm] = useState<WebSettingsView | null>(null);
    // host 规则用独立的文本草稿：若直接由数组 join 回填，用户按下回车新增的空行会被立刻吃掉。
    const [allowedText, setAllowedText] = useState('');
    const [blockedText, setBlockedText] = useState('');
    const [saving, setSaving] = useState(false);
    const [testUrl, setTestUrl] = useState('');
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ ok: boolean; detail: string; ms: number } | null>(null);

    const applyForm = (data: WebSettingsView) => {
        setForm(data);
        setAllowedText(data.allowedHosts.join('\n'));
        setBlockedText(data.blockedHosts.join('\n'));
    };

    const { loading, data, error, refresh, mutate } = useRequest(
        async () => {
            const res = await fetchWebSettingsApi();
            if (res.code !== SUCCESS_CODE || !res.data) throw new Error('Web 访问设置加载失败');
            return res.data;
        },
        {
            onSuccess: (data) => {
                if (data) applyForm(data);
            }
        }
    );

    if (error) return <LoadFailure title="Web 访问设置加载失败" retry={refresh} loading={loading} />;
    if (!data || !form) return <LoadingState />;
    const changes = webPatch(data, form, allowedText, blockedText);
    const dirty = Object.keys(changes).length > 0;
    const busy = saving || testing;

    const patch = <K extends keyof WebSettingsView>(key: K, value: WebSettingsView[K]) => {
        setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    };

    const handleSave = async () => {
        if (busy || !dirty) return;
        setSaving(true);
        try {
            const res = await updateWebSettingsApi(changes);
            if (res.code === SUCCESS_CODE && res.data) {
                mutate(res.data);
                applyForm(res.data);
                setTestResult(null);
                message.success('Web 访问设置已保存，下一轮对话生效');
            }
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        // 测试接口只读取已保存规则，不能让未保存的域名限制看似已经生效。
        if (dirty || busy) return;
        const url = testUrl.trim();
        if (!url) {
            message.warning('请先填写要测试的 URL');
            return;
        }
        setTesting(true);
        setTestResult(null);
        try {
            const res = await testWebFetchApi(url);
            if (res.code === SUCCESS_CODE && res.data) {
                setTestResult(res.data);
            }
        } finally {
            setTesting(false);
        }
    };

    const reading = (
        <ConfigProvider componentDisabled={busy}>
            <div className="web-access-rows">
                <div className="web-access-row">
                    <div>
                        <div className="web-access-title">允许网页访问</div>
                        <div className="web-access-hint">
                            同时控制网页读取和搜索。网址和正文会发送给模型并写入会话。
                        </div>
                    </div>
                    <Switch
                        aria-label="允许网页访问"
                        checked={form.enabled}
                        onChange={(enabled) => patch('enabled', enabled)}
                    />
                </div>
                <div className="web-access-row">
                    <div className="web-access-title">允许网页读取</div>
                    <Switch
                        aria-label="允许网页读取"
                        disabled={!form.enabled}
                        checked={form.fetchEnabled}
                        onChange={(value) => patch('fetchEnabled', value)}
                    />
                </div>

                <div className="web-access-row">
                    <div className="web-access-title">读取与搜索确认方式</div>
                    <Radio.Group
                        aria-label="读取与搜索确认方式"
                        value={form.requireApproval}
                        onChange={(event) => patch('requireApproval', event.target.value)}
                    >
                        <Radio value="never">自动放行</Radio>
                        <Radio value="always">每次确认</Radio>
                    </Radio.Group>
                </div>
            </div>

            <details className="web-group">
                <summary>
                    域名规则<span>{allowedText.trim() || blockedText.trim() ? '已设置规则' : '未设置'}</span>
                </summary>
                <div className="web-access-hint">
                    每行一个域名，支持 *.example.com。禁止列表优先，规则也适用于搜索服务。
                </div>
                <div className="web-access-columns">
                    <label className="web-access-field">
                        <span className="web-access-field-label">允许的域名（留空表示不限制）</span>
                        <Input.TextArea
                            rows={3}
                            placeholder={'example.com\n*.wikipedia.org'}
                            value={allowedText}
                            onChange={(event) => setAllowedText(event.target.value)}
                        />
                    </label>
                    <label className="web-access-field">
                        <span className="web-access-field-label">禁止的域名</span>
                        <Input.TextArea
                            rows={3}
                            placeholder={'internal.example.com'}
                            value={blockedText}
                            onChange={(event) => setBlockedText(event.target.value)}
                        />
                    </label>
                </div>
            </details>
            <details className="web-group">
                <summary>
                    请求限制与代理
                    <span>
                        {form.timeoutMs / 1000} 秒 · {form.proxyUrl.trim() ? '手动代理' : '自动代理'}
                    </span>
                </summary>
                <div className="web-access-grid">
                    <label className="web-access-field">
                        <span className="web-access-field-label">超时（秒）</span>
                        <InputNumber
                            min={1}
                            max={60}
                            step={0.1}
                            value={form.timeoutMs / 1000}
                            onChange={(value) =>
                                patch('timeoutMs', value === null ? form.timeoutMs : Math.round(value * 1000))
                            }
                        />
                    </label>
                    <label className="web-access-field">
                        <span className="web-access-field-label">解压后上限（KiB）</span>
                        <InputNumber
                            min={64}
                            max={10 * 1024}
                            value={Number((form.maxBytes / 1024).toFixed(3))}
                            // 清空时保留当前字节值，避免覆盖已保存值或经 KiB 换算丢失精度。
                            onChange={(value) =>
                                patch('maxBytes', value === null ? form.maxBytes : Math.round(value * 1024))
                            }
                        />
                    </label>
                    <label className="web-access-field">
                        <span className="web-access-field-label">正文上限（字符）</span>
                        <InputNumber
                            min={1000}
                            max={100_000}
                            step={1000}
                            precision={0}
                            value={form.maxChars}
                            onChange={(value) => patch('maxChars', value ?? form.maxChars)}
                        />
                    </label>
                </div>

                <div className="web-access-columns">
                    <label className="web-access-field">
                        <span className="web-access-field-label">手动代理（可选）</span>
                        <Input
                            placeholder="自动选择"
                            value={form.proxyUrl}
                            onChange={(event) => patch('proxyUrl', event.target.value)}
                        />
                    </label>
                </div>
            </details>
            <div className="web-access-test">
                <div className="web-access-title">测试网页读取</div>
                {dirty && <div className="web-access-hint">保存读取设置后即可测试。</div>}
                <div className="web-access-test-row">
                    <Input
                        placeholder="https://example.com"
                        aria-label="测试网址"
                        value={testUrl}
                        onChange={(event) => {
                            setTestUrl(event.target.value);
                            setTestResult(null);
                        }}
                        onPressEnter={handleTest}
                    />
                    <Button loading={testing} disabled={busy || dirty || !testUrl.trim()} onClick={handleTest}>
                        测试读取
                    </Button>
                </div>
                {!dirty && testResult && (
                    <div
                        role="status"
                        className={
                            testResult.ok
                                ? 'web-access-test-result web-access-test-result--ok'
                                : 'web-access-test-result web-access-test-result--error'
                        }
                    >
                        {testResult.ok ? '抓取成功' : '抓取失败'} · {testResult.ms}ms · {testResult.detail}
                    </div>
                )}
            </div>

            <div className={cx('web-access-actions', dirty && 'is-dirty')}>
                {dirty && (
                    <Button disabled={busy} onClick={() => applyForm(data)}>
                        撤销修改
                    </Button>
                )}
                <Button type="primary" disabled={busy || !dirty} loading={saving} onClick={handleSave}>
                    保存读取设置
                </Button>
            </div>
        </ConfigProvider>
    );
    return (
        <div className={cx('web-access-panel', styles.toString())}>
            <Tabs
                items={[
                    { key: 'read', label: dirty ? '网页读取 · 未保存' : '网页读取', children: reading },
                    {
                        key: 'search',
                        label: '网页搜索',
                        children: <SearchSettings webEnabled={data.enabled} webDirty={dirty || busy} />
                    }
                ]}
            />
        </div>
    );
}

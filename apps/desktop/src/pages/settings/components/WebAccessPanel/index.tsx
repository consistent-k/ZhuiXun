import { useRequest } from 'ahooks';
import { App, Button, ConfigProvider, Input, InputNumber, Radio, Switch } from 'antd';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchWebSettingsApi, testWebFetchApi, updateWebSettingsApi } from '@/services';
import type { WebSettingsView } from '@/services';

import { webPatch } from './draft';
import useStyles from './styles';

/**
 * Web 访问设置面板（本期仅 WebFetch）。
 *
 * 真源在后端 settings.json；面板维护一份草稿，点「保存」后以后端返回为准。
 * 搜索相关配置在 WebSearch 阶段再新增，这里不预留无效输入项。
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
                if (!res.data.ok) message.warning('抓取失败，请查看下方原因');
            }
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className={cx('web-access-panel', styles.toString())}>
            <ConfigProvider componentDisabled={busy}>
                <div className="web-access-rows">
                    <div className="web-access-row">
                        <div>
                            <div className="web-access-title">开启 Web 访问</div>
                            <div className="web-access-hint">
                                允许智能体读取用户给出的网页与在线文档。抓取的 URL
                                与正文会发送给模型服务并写入会话记录。
                            </div>
                        </div>
                        <Switch
                            aria-label="开启 Web 访问"
                            checked={form.enabled}
                            onChange={(checked) => patch('enabled', checked)}
                        />
                    </div>

                    <div className="web-access-row">
                        <div>
                            <div className="web-access-title">允许读取网页（WebFetch）</div>
                            <div className="web-access-hint">
                                只读、无本地副作用；仅支持 html / 纯文本 / markdown / json。
                            </div>
                        </div>
                        <Switch
                            aria-label="允许读取网页"
                            checked={form.fetchEnabled}
                            disabled={busy || !form.enabled}
                            onChange={(checked) => patch('fetchEnabled', checked)}
                        />
                    </div>

                    <div className="web-access-row">
                        <div>
                            <div className="web-access-title">网页读取确认方式</div>
                            <div className="web-access-hint">选择「每次确认」后，读取网页前会先请求确认。</div>
                        </div>
                        <Radio.Group
                            aria-label="网页读取确认方式"
                            value={form.requireApproval}
                            onChange={(event) => patch('requireApproval', event.target.value)}
                        >
                            <Radio value="never">自动放行</Radio>
                            <Radio value="always">每次确认</Radio>
                        </Radio.Group>
                    </div>
                </div>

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
                        <span className="web-access-field-label">解压后完整响应上限（KiB）</span>
                        <InputNumber
                            min={64}
                            max={10 * 1024}
                            value={Number((form.maxBytes / 1024).toFixed(3))}
                            // 清空时保留当前字节值，避免覆盖已保存值或经 KiB 换算丢失精度。
                            onChange={(value) =>
                                patch('maxBytes', value === null ? form.maxBytes : Math.round(value * 1024))
                            }
                        />
                        <span className="web-access-hint">
                            当前为 {form.maxBytes.toLocaleString()} 字节。先检查完整响应大小，再按字符数截断正文。
                        </span>
                    </label>
                    <label className="web-access-field">
                        <span className="web-access-field-label">返回正文上限（字符）</span>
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
                        <span className="web-access-field-label">可信代理（留空直连）</span>
                        <Input
                            placeholder="http://127.0.0.1:7890"
                            value={form.proxyUrl}
                            onChange={(event) => patch('proxyUrl', event.target.value)}
                        />
                        <span className="web-access-hint">
                            填写 HTTP(S) 代理地址。代理负责解析目标，仅连接允许列表中逐一填写的 HTTPS 域名。
                        </span>
                    </label>
                </div>

                <div className="web-access-columns">
                    <label className="web-access-field">
                        <span className="web-access-field-label">允许的域名（留空表示不限制）</span>
                        <Input.TextArea
                            rows={4}
                            placeholder={'example.com\n*.wikipedia.org'}
                            value={allowedText}
                            onChange={(event) => setAllowedText(event.target.value)}
                        />
                    </label>
                    <label className="web-access-field">
                        <span className="web-access-field-label">禁止的域名（优先于允许列表）</span>
                        <Input.TextArea
                            rows={4}
                            placeholder={'internal.example.com'}
                            value={blockedText}
                            onChange={(event) => setBlockedText(event.target.value)}
                        />
                    </label>
                </div>
                <div className="web-access-hint web-access-hint--block">
                    每行填写一个域名，支持 example.com 和
                    *.example.com。直连时拦截解析到非公网地址的域名。代理模式由可信代理负责目标解析。
                </div>

                <div className="web-access-actions">
                    <Button type="primary" disabled={busy || !dirty} loading={saving} onClick={handleSave}>
                        保存
                    </Button>
                </div>

                <div className="web-access-test">
                    <div className="web-access-title">连通性测试</div>
                    <div className="web-access-hint">
                        {dirty
                            ? 'Web 设置已修改，请先保存再测试。'
                            : '使用已保存的规则实际读取网页，仅返回标题与正文长度。'}
                    </div>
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
                            测试
                        </Button>
                    </div>
                    {!dirty && testResult && (
                        <div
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
            </ConfigProvider>
        </div>
    );
}

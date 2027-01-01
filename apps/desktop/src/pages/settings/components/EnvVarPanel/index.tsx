import { useRequest } from 'ahooks';
import { App, Button, Form, Input, Popconfirm, Spin, Tag } from 'antd';
import { CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import Modal from '@/components/Modal';
import { SUCCESS_CODE } from '@/constant/code';
import { listEnvApi, removeEnvVarApi, setEnvVarApi } from '@/services';

import useStyles from './styles';

/** 环境变量键名：大写字母开头，仅大写字母/数字/下划线（与后端 ENV_KEY_RULE 对齐）。 */
const ENV_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;

interface EnvFormValues {
    key: string;
    value: string;
}

/**
 * 环境变量通用配置面板：统一管理 settings.json 的 env 段（技能/脚本/MCP 经 process.env 读取）。
 * 出于安全，后端只回键名、不下发值；此处列表显示键名和填写状态，修改即覆盖、不回显原值。
 */
export function EnvVarPanel() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const [form] = Form.useForm<EnvFormValues>();
    // editingKey: null=未开弹窗；''=新增；非空=修改该键的值（键名锁定）
    const [editingKey, setEditingKey] = useState<string | null>(null);

    const submitting = useRef(false);
    const { data, loading, refresh, error } = useRequest(async () => {
        const res = await listEnvApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('环境变量加载失败');
        return res.data;
    });
    const keys = data?.keys ?? [];

    const openCreate = () => {
        setEditingKey('');
        form.resetFields();
    };
    const openEdit = (key: string) => {
        setEditingKey(key);
        form.setFieldsValue({ key, value: '' });
    };

    const closeEditor = () => {
        // 表单实例独立于弹窗，关闭后显式移除输入值，避免下次编辑带入旧内容。
        form.resetFields();
        setEditingKey(null);
    };
    const [saving, setSaving] = useState(false);
    const runSave = async (values: EnvFormValues) => {
        if (submitting.current || editingKey === null) return;
        submitting.current = true;
        setSaving(true);
        try {
            const res = await setEnvVarApi(editingKey || values.key, values.value, editingKey === '');
            if (res.code !== SUCCESS_CODE) return;
            message.success('已保存，新对话即可使用');
            closeEditor();
            refresh();
        } finally {
            submitting.current = false;
            setSaving(false);
        }
    };

    const handleDelete = async (key: string) => {
        const res = await removeEnvVarApi(key);
        if (res.code === SUCCESS_CODE) {
            message.success('已删除');
            refresh();
        }
    };

    if (error) return <LoadFailure title="环境变量加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    return (
        <Spin spinning={loading} className={cx('env-panel', styles.toString())}>
            <div className="env-panel-row">
                <div>
                    <div className="env-panel-hint">
                        技能、脚本和 MCP 服务可读取这些变量。已连接的服务需重连才能读取新值。
                    </div>
                </div>
                <Button type="primary" icon={<Plus />} onClick={openCreate}>
                    新增变量
                </Button>
            </div>

            <div className="env-panel-list-header">环境变量（{keys.length}）</div>

            {keys.length === 0 ? (
                <EmptyState title="暂无环境变量" />
            ) : (
                <div className="env-panel-list">
                    {keys.map((key) => (
                        <div key={key} className="env-panel-item">
                            <div className="env-panel-item-main">
                                <code className="env-panel-item-key">{key}</code>
                                <Tag
                                    className="env-panel-item-tag"
                                    color={data.pendingKeys.includes(key) ? 'warning' : 'success'}
                                >
                                    {data.pendingKeys.includes(key) ? '待填写' : '已配置'}
                                </Tag>
                            </div>
                            <div className="env-panel-item-meta">
                                <Button type="text" size="small" icon={<Pencil />} onClick={() => openEdit(key)}>
                                    修改值
                                </Button>
                                <Popconfirm
                                    icon={<CircleAlert />}
                                    title="删除此环境变量？"
                                    description="删除后依赖它的技能可能无法使用"
                                    onConfirm={() => handleDelete(key)}
                                    okText="删除"
                                    cancelText="取消"
                                    okButtonProps={{ danger: true }}
                                >
                                    <Button type="text" size="small" danger icon={<Trash2 />}>
                                        删除
                                    </Button>
                                </Popconfirm>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <Modal
                open={editingKey !== null}
                title={editingKey ? '修改环境变量' : '新增环境变量'}
                confirmLoading={saving}
                cancelButtonProps={{ disabled: saving }}
                onCancel={() => {
                    if (!submitting.current) closeEditor();
                }}
                onOk={() => form.submit()}
            >
                <Form
                    disabled={saving}
                    scrollToFirstError={{ focus: true }}
                    form={form}
                    layout="vertical"
                    onFinish={runSave}
                    requiredMark={false}
                >
                    <Form.Item
                        name="key"
                        label="变量名"
                        rules={[
                            { required: true, message: '请输入变量名' },
                            { max: 64, message: '变量名不能超过 64 个字符' },
                            {
                                validator: async (_, key) => {
                                    if (editingKey === '' && keys.includes(key))
                                        throw new Error('该变量已存在，请从列表修改值');
                                }
                            },
                            {
                                pattern: ENV_KEY_PATTERN,
                                message: '大写字母开头，仅支持大写字母、数字、下划线'
                            }
                        ]}
                    >
                        {editingKey ? (
                            <Input.TextArea readOnly autoSize />
                        ) : (
                            <Input placeholder="如 TENCENT_DOCS_TOKEN" autoComplete="off" />
                        )}
                    </Form.Item>
                    <Form.Item name="value" label="变量值" rules={[{ required: true, message: '请输入变量值' }]}>
                        <Input.Password
                            placeholder={editingKey ? '输入新值，保存后替换原值' : '粘贴 API Key / Token'}
                            autoComplete="new-password"
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </Spin>
    );
}

export default EnvVarPanel;

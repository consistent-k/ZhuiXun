import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { clearCache, useRequest } from 'ahooks';
import { App, Button, Form, Input, Popconfirm, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useRef, useState } from 'react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { Modal } from '@/components/Modal';
import { SUCCESS_CODE } from '@/constant/code';
import { deleteCommandApi, fetchCommandApi, fetchCommandsApi, saveCommandApi } from '@/services';
import type { CommandSummary } from '@/types/command';

import useStyles from './styles';

interface CommandFormValues {
    name: string;
    description?: string;
    argumentHint?: string;
    body: string;
}

/** 与输入框联想共用的缓存键：保存 / 删除后清缓存，回到对话页即刷新。 */
const SUGGESTION_CACHE_KEY = 'slash-commands';

/**
 * 设置页「命令」：管理自定义 slash 命令宏（`~/.zhuixun/commands/<name>.md`）。
 * 模板支持 `$ARGUMENTS`（全部参数）与 `$1`…`$9`（按位参数）；内置命令只读展示。
 */
export function CommandPanel() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    // 原生回车与底部按钮共用提交入口，React loading 更新前也必须防止重复写入。
    const submitInFlight = useRef(false);
    const [form] = Form.useForm<CommandFormValues>();
    const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; name?: string } | null>(null);
    const [saving, setSaving] = useState(false);

    const { data, loading, refresh, error } = useRequest(async () => {
        const res = await fetchCommandsApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('命令加载失败');
        return res.data;
    });

    // 后点击的命令优先，避免慢响应覆盖当前表单；新建时也要取消未完成的读取。
    const detail = useRequest(
        async (name: string) => {
            const res = await fetchCommandApi(name);
            if (res.code !== SUCCESS_CODE || res.data?.name !== name || typeof res.data.body !== 'string')
                throw new Error('命令正文加载失败');
            return res.data;
        },
        {
            manual: true,
            onSuccess: (command) => {
                form.resetFields();
                form.setFieldsValue(command);
                setEditing({ mode: 'edit', name: command.name });
            }
        }
    );
    const openCreate = () => {
        detail.cancel();
        form.resetFields();
        setEditing({ mode: 'create' });
    };

    const afterChange = () => {
        clearCache(SUGGESTION_CACHE_KEY);
        refresh();
    };

    const handleSubmit = async (values: CommandFormValues) => {
        if (submitInFlight.current) return;
        submitInFlight.current = true;
        setSaving(true);
        try {
            const res = await saveCommandApi(
                values.name,
                {
                    description: values.description,
                    argumentHint: values.argumentHint,
                    body: values.body
                },
                editing?.mode === 'create'
            );
            if (res.code !== SUCCESS_CODE) return;
            message.success(editing?.mode === 'edit' ? '命令已更新' : '命令已创建');
            setEditing(null);
            afterChange();
        } finally {
            submitInFlight.current = false;
            setSaving(false);
        }
    };

    const handleDelete = async (name: string) => {
        if (detail.params[0] === name) detail.cancel();
        const res = await deleteCommandApi(name);
        if (res.code === SUCCESS_CODE) {
            message.success('命令已删除');
            afterChange();
        }
    };

    const nameColumn = {
        title: '命令',
        dataIndex: 'name',
        render: (name: string, row: CommandSummary) => (
            <span>
                <code className="command-panel-name">/{name}</code>
                {row.argumentHint && <span className="command-panel-meta">{row.argumentHint}</span>}
            </span>
        )
    };
    const descColumn = { title: '说明', dataIndex: 'description', render: (d?: string) => d || '-' };

    const userColumns: ColumnsType<CommandSummary> = [
        nameColumn,
        descColumn,
        {
            title: '操作',
            key: 'action',
            width: 120,
            render: (_: unknown, row) => (
                <span>
                    <Button
                        type="text"
                        size="small"
                        icon={<EditOutlined />}
                        aria-label="编辑命令"
                        loading={detail.loading && detail.params[0] === row.name}
                        onClick={() => detail.run(row.name)}
                    />
                    <Popconfirm
                        title={`删除 /${row.name}？`}
                        onConfirm={() => handleDelete(row.name)}
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                    >
                        <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="删除命令" />
                    </Popconfirm>
                </span>
            )
        }
    ];

    if (error) return <LoadFailure title="命令加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    return (
        <div className={cx('command-panel', styles.toString())}>
            <div className="command-panel-toolbar">
                <span className="command-panel-hint">
                    在输入框输入 <code>/命令名 参数</code>{' '}
                    即可把模板展开为完整提示词发送；命令只是提示词模板，不会执行任何程序。
                </span>
                <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                    新建命令
                </Button>
            </div>
            {detail.error && !editing && (
                <LoadFailure title="命令正文加载失败" retry={detail.refresh} loading={detail.loading} />
            )}
            <Table
                loading={loading}
                size="small"
                rowKey="name"
                columns={userColumns}
                dataSource={data?.user ?? []}
                pagination={false}
                locale={{ emptyText: <EmptyState title="暂无自定义命令" /> }}
            />

            <div className="command-panel-section">
                内置命令 <Tag>只读</Tag>
            </div>
            <Table
                size="small"
                rowKey="name"
                columns={[nameColumn, descColumn]}
                dataSource={data?.builtin ?? []}
                pagination={false}
            />

            <Modal
                className={cx('command-panel-modal', styles.toString())}
                title={editing?.mode === 'edit' ? `编辑 /${editing.name}` : '新建命令'}
                open={!!editing}
                confirmLoading={saving}
                onOk={() => form.submit()}
                onCancel={() => {
                    if (!submitInFlight.current) setEditing(null);
                }}
            >
                <Form<CommandFormValues> disabled={saving} onFinish={handleSubmit} form={form} layout="vertical">
                    <Form.Item
                        name="name"
                        label="命令名"
                        extra="小写字母、数字与连字符，1–32 位；不能与内置命令 new / help / compact 重名"
                        rules={[
                            { required: true, message: '请输入命令名' },
                            {
                                validator: async (_, name) => {
                                    if (editing?.mode !== 'create') return;
                                    if (data.user.some((item) => item.name === name))
                                        throw new Error('该命令已存在，请从列表编辑');
                                    if (data.builtin.some((item) => item.name === name))
                                        throw new Error('不能使用内置命令名');
                                }
                            },
                            {
                                pattern: /^[a-z0-9][a-z0-9-]{0,31}$/,
                                message: '只能包含小写字母、数字与连字符，且以字母或数字开头'
                            }
                        ]}
                    >
                        <Input prefix="/" placeholder="review" disabled={editing?.mode === 'edit'} autoComplete="off" />
                    </Form.Item>
                    <Form.Item name="description" label="说明">
                        <Input placeholder="审查指定文件的代码质量" maxLength={200} />
                    </Form.Item>
                    <Form.Item name="argumentHint" label="参数提示">
                        <Input placeholder="<文件路径>" maxLength={200} />
                    </Form.Item>
                    <Form.Item
                        name="body"
                        label="模板正文"
                        extra="$ARGUMENTS 替换为全部参数，$1…$9 为按空白切分的第 N 个参数（支持引号）；没有占位符时参数追加到末尾。"
                        rules={[{ required: true, whitespace: true, message: '请输入模板正文' }]}
                    >
                        <Input.TextArea
                            className="command-panel-body"
                            autoSize={{ minRows: 6, maxRows: 16 }}
                            maxLength={20000}
                            placeholder={'请审查 $1 的代码：\n1. 找出潜在 bug\n2. 给出修改建议'}
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}

export default CommandPanel;

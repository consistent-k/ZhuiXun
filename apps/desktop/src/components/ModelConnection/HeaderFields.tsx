import { Button, Flex, Form, Input, Typography } from 'antd';
import { Plus, Trash2 } from 'lucide-react';

import type { HeaderRow } from './headers';

export function HeaderFields({ saved = [] }: { saved?: string[] }) {
    const form = Form.useFormInstance();
    const rows: HeaderRow[] = Form.useWatch('headerRows', form) ?? [];
    return (
        <Form.List name="headerRows" initialValue={saved.map((name) => ({ name }))}>
            {(fields, { add, remove }) => (
                <Flex vertical gap={8}>
                    <Flex align="center" justify="space-between">
                        <Typography.Text>自定义请求头（可选）</Typography.Text>
                        <Button
                            type="link"
                            size="small"
                            icon={<Plus size={16} />}
                            onClick={() => add({ name: '', value: '' })}
                        >
                            添加请求头
                        </Button>
                    </Flex>
                    {fields.map(({ key, name }) => {
                        const keep = saved.includes(rows[name]?.name?.trim().toLowerCase());
                        return (
                            <Flex key={key} gap={8} align="start">
                                <Form.Item
                                    style={{ flex: 1, minWidth: 0, marginBottom: 0 }}
                                    name={[name, 'name']}
                                    rules={[
                                        { required: true, whitespace: true, message: '请输入名称' },
                                        { pattern: /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, message: '请求头名称格式无效' },
                                        {
                                            validator: (_, value) => {
                                                const all: HeaderRow[] = form.getFieldValue('headerRows');
                                                return all.some(
                                                    (r, i) =>
                                                        i !== name && r?.name?.toLowerCase() === value?.toLowerCase()
                                                )
                                                    ? Promise.reject(Error('名称不能重复'))
                                                    : Promise.resolve();
                                            }
                                        }
                                    ]}
                                >
                                    <Input
                                        aria-label="请求头名称"
                                        placeholder="名称，如 X-Project"
                                        autoComplete="off"
                                    />
                                </Form.Item>
                                <Form.Item
                                    style={{ flex: 1.4, minWidth: 0, marginBottom: 0 }}
                                    name={[name, 'value']}
                                    rules={keep ? [] : [{ required: true, whitespace: true, message: '请输入值' }]}
                                >
                                    <Input.Password
                                        aria-label="请求头值"
                                        autoComplete="new-password"
                                        placeholder={keep ? '留空保留已保存的值' : '请求头值'}
                                    />
                                </Form.Item>
                                <Button
                                    type="text"
                                    danger
                                    aria-label="删除请求头"
                                    icon={<Trash2 size={16} />}
                                    onClick={() => remove(name)}
                                />
                            </Flex>
                        );
                    })}
                </Flex>
            )}
        </Form.List>
    );
}

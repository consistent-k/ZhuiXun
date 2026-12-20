import { App, Form, Input } from 'antd';
import { useEffect, useRef, useState } from 'react';

import Modal from '@/components/Modal';
import { useProjectStore } from '@/stores';

interface FormValues {
    name: string;
}

interface ProjectCreateModalProps {
    open: boolean;
    onClose: () => void;
    /** 创建成功后回调，携带新项目 id（父组件据此跳转） */
    onCreated: (projectId: string) => void;
}

/** 新建项目弹窗：统一为声明式 <Modal> + <Form> 写法 */
export function ProjectCreateModal({ open, onClose, onCreated }: ProjectCreateModalProps) {
    const { message } = App.useApp();
    // 原生回车与底部按钮共用提交入口，React loading 更新前也必须防止重复写入。
    const submitInFlight = useRef(false);
    const [form] = Form.useForm<FormValues>();
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (open) form.resetFields();
    }, [open, form]);

    const handleSubmit = async (values: FormValues) => {
        if (submitInFlight.current) return;
        const { name } = values;
        submitInFlight.current = true;
        setSubmitting(true);
        try {
            const id = await useProjectStore.getState().createProject({ name: name.trim() });
            if (id) {
                message.success('项目已创建');
                onCreated(id);
                onClose();
            }
        } finally {
            submitInFlight.current = false;
            setSubmitting(false);
        }
    };

    return (
        <Modal
            title="新建项目"
            open={open}
            onCancel={onClose}
            onOk={() => form.submit()}
            okText="创建"
            confirmLoading={submitting}
        >
            <Form<FormValues> form={form} layout="vertical" autoComplete="off" onFinish={handleSubmit}>
                <Form.Item
                    name="name"
                    label="项目名称"
                    rules={[{ required: true, whitespace: true, message: '请输入项目名称' }]}
                >
                    <Input autoFocus placeholder="项目名称，如「产品发布」" />
                </Form.Item>
            </Form>
        </Modal>
    );
}

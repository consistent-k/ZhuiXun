import { useRequest } from 'ahooks';
import { App } from 'antd';

import { SUCCESS_CODE } from '@/constant/code';
import { fetchAppSettingsApi, updateAppSettingsApi, type AppSettingsPatch } from '@/services';

/** 读取失败时不提供可写的默认值。开关与数值共用写入状态，保存后以服务端返回值为准。 */
export function useAppPreferences() {
    const { message } = App.useApp();
    const { data, error, refresh, loading, mutate } = useRequest(async () => {
        const res = await fetchAppSettingsApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('应用设置加载失败');
        return res.data;
    });
    const {
        run: save,
        loading: saving,
        params
    } = useRequest(
        async (patch: AppSettingsPatch, feedback: string, onSaved?: () => void) => {
            const res = await updateAppSettingsApi(patch);
            if (res.code !== SUCCESS_CODE || !res.data) return;
            mutate(res.data);
            onSaved?.();
            message.success(feedback);
        },
        { manual: true }
    );
    return { data, error, refresh, loading, save, saving, pending: saving ? params[0] : undefined };
}

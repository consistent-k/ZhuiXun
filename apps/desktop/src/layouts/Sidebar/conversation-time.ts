import dayjs from '@/utils/dayjs';

/** 近期会话显示相对时间，同年省略年份，为侧栏标题留出空间。 */
export function formatConversationTime(timestamp: number, now = dayjs()): string {
    const updated = dayjs(timestamp);
    if (now.diff(updated, 'day') < 7) return updated.locale('zh-cn').from(now);
    return updated.format(now.isSame(updated, 'year') ? 'MM/DD' : 'YYYY/MM/DD');
}

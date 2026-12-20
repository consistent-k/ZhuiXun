import { expect, it } from 'vitest';

import { formatConversationTime } from '@/layouts/Sidebar/conversation-time';
import dayjs from '@/utils/dayjs';

it('近期保留相对时间，满七天后同年省略年份，跨年显示完整日期', () => {
    const now = dayjs('2026-01-10T09:00:00');
    expect(formatConversationTime(now.subtract(3, 'minute').valueOf(), now)).toBe('3 分钟前');
    expect(formatConversationTime(now.subtract(7, 'day').valueOf(), now)).toBe('01/03');
    expect(formatConversationTime(dayjs('2025-12-31').valueOf(), now)).toBe('2025/12/31');
});

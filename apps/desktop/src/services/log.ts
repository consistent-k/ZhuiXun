import request, { API_BASE_URL, authHeaders, type BaseResponse } from '@/utils/request';

/** 日志级别 */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

/** 一条日志记录（后端 NDJSON，字段按需透出） */
export interface LogRecord {
    ts: string;
    level: LogLevel;
    module?: string;
    requestId?: string;
    msg: string;
    [key: string]: unknown;
}

/** 日志查询结果：是否已开启落盘 + 记录列表（最新优先） */
export interface LogsResult {
    enabled: boolean;
    records: LogRecord[];
}

/** 查询近期后端日志（最新优先）。level 为最低级别过滤。 */
export function fetchLogsApi(params?: {
    level?: LogLevel;
    limit?: number;
    since?: number;
}): Promise<BaseResponse<LogsResult>> {
    return request.get('/api/logs', { params });
}

/** 外链会交给系统浏览器，无法携带桌面端认证头。仅在应用内请求原始 NDJSON。 */
export async function exportLogsApi(): Promise<Blob> {
    const response = await fetch(`${API_BASE_URL}/api/logs/export`, { headers: authHeaders() });
    if (response.status === 404) throw new Error('当天暂无日志文件');
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
        throw new Error('日志导出失败，请稍后重试');
    }
    return response.blob();
}

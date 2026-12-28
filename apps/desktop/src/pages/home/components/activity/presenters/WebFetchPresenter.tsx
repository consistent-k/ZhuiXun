import { Globe } from 'lucide-react';

import { hostOf } from '../format';
import { readInput, readOutputRecord, readString, type ToolItem } from '../model';
import type { ToolPresentation } from '../presentation';

import { WebFetchBody } from './bodies/WebFetchBody';

export function webFetchPresentation(item: ToolItem): ToolPresentation {
    const input = readInput(item);
    const output = readOutputRecord(item);
    const url = readString(input, ['url']);
    const title = readString(output, ['title']);
    const ok = output.ok !== false;
    const search = item.toolName === 'WebSearch';
    const label = search ? '搜索网页' : output.answer ? '提取网页证据' : '读取网页';
    const question = readString(input, search ? ['query'] : ['prompt', 'focus']);

    return {
        icon: <Globe />,
        kindLabel: ok ? label : search ? '网页搜索失败' : '网页读取失败',
        primary: search ? '搜索网页' : url ? hostOf(url) : '读取网页',
        secondary: [output.cached === true ? '已缓存' : '', question || title || url].filter(Boolean).join(' · '),
        sourceLabel: '内置',
        autoOpen: ok ? 'never' : 'attention',
        Body: WebFetchBody
    };
}

import { RobotOutlined } from '@ant-design/icons';

import { delegationSummary } from '../delegation';
import { truncateSingleLine } from '../format';
import { readInput, readOutputRecord, readString, type ToolItem } from '../model';
import type { ToolPresentation } from '../presentation';

import { TaskBody } from './bodies/TaskBody';

export function taskPresentation(item: ToolItem): ToolPresentation {
    const input = readInput(item);
    const description = readString(input, ['description']);
    return {
        icon: <RobotOutlined />,
        ...delegationSummary(input, readOutputRecord(item)),
        primary: description ? truncateSingleLine(description, 90) : '子任务',
        sourceLabel: undefined,
        autoOpen: 'attention',
        Body: TaskBody
    };
}

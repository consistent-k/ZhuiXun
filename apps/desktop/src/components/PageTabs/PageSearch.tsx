import { Input, type InputProps } from 'antd';
import { CircleX, Search } from 'lucide-react';

import { colors, controlHeights, rounded } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) =>
    css({
        '&.zhuixun-input-affix-wrapper': {
            height: controlHeights.controlHeight,
            borderRadius: rounded.lg,
            background: colors['surface-soft'],
            borderColor: 'transparent',
            '&:focus-within': { borderColor: colors.muted, boxShadow: 'none' },
            '& .lucide-search': { color: colors.muted, marginRight: 4 },
            '& input': { fontSize: 13 }
        }
    })
);

/** 列表即时筛选。宽度由所在工具栏决定。 */
export default function PageSearch({ className, ...props }: InputProps) {
    const { styles, cx } = useStyles();
    return (
        <Input
            {...props}
            className={cx(styles.toString(), className)}
            prefix={<Search />}
            allowClear={{ clearIcon: <CircleX /> }}
        />
    );
}

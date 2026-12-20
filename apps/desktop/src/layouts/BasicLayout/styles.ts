import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css, token }) => {
    return css({
        '&.basic-layout': {
            // 标题栏以下的页面共用上下留白，侧栏收起时切换为紧凑间距。
            '--page-block-inset': '24px',
            '@media (max-width: 760px)': { '--page-block-inset': '16px' },
            display: 'flex',
            height: '100dvh',
            overflow: 'hidden',
            '& .layout-content': { display: 'flex', flex: 1, minWidth: 0, minHeight: 0 },
            background: token.colorBgLayout
        }
    });
});

export default useStyles;

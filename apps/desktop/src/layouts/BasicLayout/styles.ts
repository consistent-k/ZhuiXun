import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css, token }) => {
    return css({
        '&.basic-layout': {
            display: 'flex',
            height: '100dvh',
            overflow: 'hidden',
            '& .layout-content': { display: 'flex', flex: 1, minWidth: 0, minHeight: 0 },
            background: token.colorBgLayout
        }
    });
});

export default useStyles;

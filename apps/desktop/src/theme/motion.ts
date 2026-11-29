/** CSS、组件库与可打断展开共用的唯一动效参数源。拖动不使用这些时长。 */
export const motion = {
    fast: 120,
    normal: 180,
    slow: 240,
    easing: 'cubic-bezier(0.2, 0, 0, 1)'
} as const;

export const motionVars = {
    '--motion-fast': `${motion.fast}ms`,
    '--motion-normal': `${motion.normal}ms`,
    '--motion-slow': `${motion.slow}ms`,
    '--motion-ease': motion.easing
};

import { useMediaQuery } from './useMediaQuery';

/** 系统偏好变更即时生效，CSS 与组件库共用同一判定。 */
export function useReducedMotion() {
    return useMediaQuery('(prefers-reduced-motion: reduce)');
}

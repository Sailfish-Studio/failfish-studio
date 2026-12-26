/**
 * @failfish-studio/app-player 包入口（应用壳，正常情况下不被其他包消费）。
 * 构建入口见 src/main.ts（vite lib：IIFE 单文件 dist/ff-player.js）。
 */
export { boot } from './main';
export type { FailfishPlayerGlobal } from '@failfish-studio/packager';

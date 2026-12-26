/**
 * @failfish-studio/packager 公共入口（包外唯一可见面）。
 *
 * 导出与打包管线全量：
 * - zip：零依赖 ZIP 写入（STORE）/读取 + CRC32 + SHA-256
 * - template：导出模板系统（内置 + 本地/远程导入，校验和验证）
 * - packager：三条导出路径（HTML / 桌面 / 移动端，共用「运行时 + 资源包」）+ .ffpack 导出
 * - budget：导出产物体积预算
 * - register：模块清单 + 导出器贡献（统一注册表挂载）
 * - runtime-boot：导出运行时引导（HTML 导出与桌面/移动宿主共用同一运行时）
 */
export * from './zip';
export * from './template';
export * from './packager';
export * from './budget';
export * from './register';
export * from './runtime-boot';

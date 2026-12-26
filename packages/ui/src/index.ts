/**
 * @failfish-studio/ui 公共入口。
 * 设计系统（tokens/样式/动效原语）+ React 19 组件库 + 积木视觉。
 * 依赖仅 core 与 react 系（不 import engine/editor）。
 */

// 设计系统
import { TOKENS_CSS, installDesignTokens } from './design/tokens';
import { COMPONENT_CSS, installComponentStyles } from './design/styles';

/** 便捷入口：一次注入 tokens + 组件样式（幂等）。 */
export function installUiStyles(): void {
  installDesignTokens();
  installComponentStyles();
}

export { TOKENS_CSS, installDesignTokens, COMPONENT_CSS, installComponentStyles };
export {
  spring,
  getMotionLevel,
  useStaggerEnter,
  useViewportFade,
  withViewTransition,
  useReducedMotion,
  type MotionLevel,
  type SpringOptions,
  type StaggerEnterHandle,
  type ViewportFadeHandle,
} from './design/motion';
export { cx } from './design/cx';

// 基础组件
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from './components/Button';
export { IconButton, type IconButtonProps, type IconButtonSize, type IconButtonVariant } from './components/IconButton';
export { Panel, type PanelProps } from './components/Panel';
export { Dialog, type DialogProps } from './components/Dialog';
export { Tabs, type TabItem, type TabsProps } from './components/Tabs';
export { Tooltip, type TooltipPlacement, type TooltipProps } from './components/Tooltip';
export { Menu, type MenuItemSpec, type MenuProps } from './components/Menu';
export { TextField, type TextFieldProps } from './components/TextField';
export { NumberField, type NumberFieldProps } from './components/NumberField';
export { Select, type SelectOption, type SelectProps } from './components/Select';
export { Checkbox, type CheckboxProps } from './components/Checkbox';
export { Slider, type SliderProps } from './components/Slider';
export { SearchInput, type SearchInputProps } from './components/SearchInput';
export { Spinner, type SpinnerProps } from './components/Spinner';
export { EmptyState, type EmptyStateProps } from './components/EmptyState';
export { Badge, type BadgeProps, type BadgeVariant } from './components/Badge';
export { Icon, ICON_PATHS, type IconName, type IconProps } from './components/Icon';
export { Toolbar, ToolbarSeparator, type ToolbarProps } from './components/Toolbar';

// 布局 / 原语
export { SplitPane, type SplitPaneProps } from './layout/SplitPane';
export { VirtualList, type VirtualListProps } from './primitives/VirtualList';
export {
  FocusTrap,
  FOCUSABLE_SELECTOR,
  queryFocusable,
  type FocusTrapProps,
} from './primitives/FocusTrap';

// 积木视觉
export { BlockView, type BlockViewProps, type DynamicOptions } from './blocks/BlockView';
export { BlockStackView, type BlockStackViewProps } from './blocks/BlockStackView';
export { PaletteView, type PaletteViewProps } from './blocks/PaletteView';

// 面板宿主
export {
  PanelHost,
  PanelComponentsContext,
  registerPanelComponent,
  usePanelComponent,
  type PanelHostProps,
} from './panels/PanelHost';

// 舞台
export { StageFrame, type StageFrameProps } from './stage/StageFrame';

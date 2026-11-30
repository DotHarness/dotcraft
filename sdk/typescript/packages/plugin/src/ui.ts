import type {
  ButtonHTMLAttributes,
  ComponentType,
  CSSProperties,
  InputHTMLAttributes,
  MouseEvent,
  ReactElement,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import type { AvatarComponentPack, AvatarOutfitWear } from "@dotcraft/avatar/react";
import type { DesktopPluginSurfaceContext } from "./contracts.js";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent" | "outline";
export type ButtonSize = "default" | "sm" | "icon" | "iconSm" | "prominent" | "toolbar";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly iconLeft?: ReactNode;
  readonly loading?: boolean;
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  readonly icon: ReactNode;
  readonly label: string;
  readonly size?: number;
  readonly radius?: number;
  readonly active?: boolean;
  readonly activeTone?: "accent" | "neutral";
  readonly tone?: "neutral" | "danger";
  readonly bordered?: boolean;
  readonly tooltipLabel?: string;
  readonly tooltipPlacement?: "top" | "bottom" | "left" | "right";
}

export type FieldSize = "default" | "toolbar";

interface SharedFieldProps {
  readonly size?: FieldSize;
  readonly frameless?: boolean;
  readonly bare?: boolean;
  readonly invalid?: boolean;
  readonly mono?: boolean;
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size">, SharedFieldProps {}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, SharedFieldProps {}

export interface SelectOption<T extends string = string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  readonly id?: string;
  readonly value: T;
  readonly options: readonly SelectOption<T>[];
  readonly onValueChange: (value: T) => void | boolean | Promise<void | boolean>;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
  readonly style?: CSSProperties;
  readonly appearance?: "field" | "frameless";
  readonly adaptiveWidth?: boolean;
}

export interface SegmentedControlOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedControlProps<T extends string = string> {
  readonly value: T;
  readonly options: readonly SegmentedControlOption<T>[];
  readonly onValueChange: (value: T) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}

export interface CheckboxProps {
  readonly id?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly label?: ReactNode;
  readonly ariaLabel?: string;
  readonly style?: CSSProperties;
}

export interface SpinnerProps {
  readonly size?: number;
  readonly label?: string;
}

export interface SkeletonProps {
  readonly width?: number | string;
  readonly height?: number | string;
  readonly radius?: number | string;
  readonly circle?: boolean;
  readonly style?: CSSProperties;
}

export interface SliderProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onValueChange: (value: number) => void;
  readonly onValueCommit?: (value: number) => void;
  readonly ariaLabel: string;
  readonly valueText?: string;
  readonly disabled?: boolean;
}

export interface ActionTooltipProps {
  readonly label: string;
  readonly multiline?: boolean;
  readonly children: ReactNode;
}

export interface ComboboxOption {
  readonly value: string;
  readonly label: string;
}

export interface ComboboxProps {
  readonly value: string;
  readonly options: readonly ComboboxOption[];
  readonly onValueChange: (value: string) => void;
  readonly ariaLabel?: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
}

export interface ModalDialogProps {
  readonly titleId?: string;
  readonly ariaLabel?: string;
  readonly role?: "dialog" | "alertdialog";
  readonly width?: number | string;
  readonly maxHeight?: number | string;
  readonly onDismiss?: () => void;
  readonly onSubmit?: () => void;
  readonly header?: ReactNode;
  readonly error?: ReactNode;
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly bodyClassName?: string;
  readonly scrimStyle?: CSSProperties;
  readonly frameStyle?: CSSProperties;
}

export interface ModalFooterProps {
  readonly leading?: ReactNode;
  readonly children: ReactNode;
}

export interface ModalHeaderProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly titleId?: string;
  readonly description?: ReactNode;
  readonly onClose?: () => void;
  readonly closeLabel?: string;
}

export interface PillSwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly "aria-label"?: string;
}

export interface SettingsPanelShellProps {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
  readonly breadcrumb?: ReactNode;
  readonly children: ReactNode;
}

export interface SettingsBreadcrumbProps {
  readonly parentLabel: string;
  readonly currentLabel: string;
  readonly onBack: () => void;
}

export interface SettingsGroupProps {
  readonly framed?: boolean;
  readonly title?: string;
  readonly description?: ReactNode;
  readonly headerAction?: ReactNode;
  readonly flush?: boolean;
  readonly children: ReactNode;
}

export interface SettingsRowProps {
  readonly label?: ReactNode;
  readonly description?: ReactNode;
  readonly htmlFor?: string;
  readonly control?: ReactNode;
  readonly controlMinWidth?: number | string;
  readonly orientation?: "inline" | "block";
  readonly align?: "center" | "flex-start";
  readonly children?: ReactNode;
}

export interface InlineDiffProps {
  readonly filePath: string;
  readonly line: number;
  readonly before: string;
  readonly after: string;
}

export interface MarkdownProps {
  readonly content: string;
}

export interface UserAvatarProps {
  readonly size?: number;
}

export interface PersonalMascotProps {
  readonly size?: number;
  readonly greeting?: boolean;
}

export interface AgentAvatarProps {
  readonly name: string;
  readonly size?: number;
  readonly animated?: boolean;
}

export interface MenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly icon?: ReactNode;
  /** Marks the item as one choice of a set, checked or not. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly danger?: boolean;
}

export interface MenuSeparator {
  readonly type: "separator";
}

export interface MenuLabel {
  readonly type: "label";
  readonly label: string;
}

export type MenuEntry = MenuItem | MenuSeparator | MenuLabel;

export interface MenuProps {
  readonly items: readonly MenuEntry[];
  readonly children: ReactElement;
}

export interface SplitButtonItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

export interface SplitButtonProps {
  readonly label: string;
  readonly onClick: () => void;
  readonly items: readonly SplitButtonItem[];
  readonly menuLabel: string;
  readonly icon?: ReactNode;
  readonly variant?: "primary" | "secondary";
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
}

export interface CatalogToolbarButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "onClick"> {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

export interface CatalogFilterOption {
  readonly value: string;
  readonly label: string;
}

export interface CatalogFilterGroup {
  readonly label: string;
  readonly value: string;
  /** The first option is the unfiltered choice. */
  readonly options: readonly CatalogFilterOption[];
  readonly onValueChange: (value: string) => void;
  readonly icon?: ReactNode;
}

export interface CatalogPageSearch {
  readonly value: string;
  readonly placeholder: string;
  readonly onValueChange: (value: string) => void;
}

export interface CatalogPageFilters {
  readonly ariaLabel: string;
  readonly groups: readonly CatalogFilterGroup[];
}

export interface CatalogPageTab<T extends string = string> {
  readonly value: T;
  readonly label: string;
}

export interface CatalogPageTabs<T extends string = string> {
  readonly value: T;
  readonly items: readonly CatalogPageTab<T>[];
  readonly onValueChange: (value: T) => void;
}

export interface CatalogPageBreadcrumbSegment {
  readonly label: string;
  readonly onClick: () => void;
}

export interface CatalogPageBreadcrumb {
  readonly parentLabel: string;
  readonly currentLabel: string;
  readonly onBack: () => void;
  /** Pages between the parent and the current one, outermost first. */
  readonly trail?: readonly CatalogPageBreadcrumbSegment[];
}

export interface CatalogPageEditableText {
  readonly value: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly onValueChange: (value: string) => void;
  readonly invalid?: boolean;
  readonly readOnly?: boolean;
}

export interface CatalogPageProps {
  readonly title: string;
  readonly titleEditor?: CatalogPageEditableText;
  readonly descriptionEditor?: CatalogPageEditableText;
  /** Controls under the title, such as a record's tags. */
  readonly meta?: ReactNode;
  readonly tabs?: CatalogPageTabs;
  /** Takes the place of `tabs`. */
  readonly breadcrumb?: CatalogPageBreadcrumb;
  readonly actions?: ReactNode;
  readonly search?: CatalogPageSearch;
  readonly filters?: CatalogPageFilters;
  readonly children: ReactNode;
}

export interface CatalogSectionProps {
  /** May hold a `WorkspaceName`. */
  readonly title: ReactNode;
  /** Shown at the end of the title row while the pointer is over it or focus is inside. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

export interface SummarySectionProps {
  readonly title: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

export interface SummaryRowProps {
  readonly leading: ReactNode;
  readonly label: string;
  readonly meta?: ReactNode;
  /** A short note on how the thread used the row's item, shown where the row has room, such as the Sources detail tab. */
  readonly detail?: string;
  readonly title?: string;
  /** Makes the row a button. */
  readonly onClick?: () => void;
}

/** The foreground workspace's name, underlined; it opens the project menu and switches the workspace without leaving the view. */
export type WorkspaceNameProps = Record<string, never>;

export interface MascotOutfitProps {
  readonly pack: AvatarComponentPack;
  readonly wear: AvatarOutfitWear;
  readonly children: ReactNode;
}

export interface SidebarRowProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly active?: boolean;
  readonly threadId?: string;
  readonly contextMenu?: readonly MenuEntry[];
  readonly onClick: () => void;
}

export interface PluginSurfaceProps<Surface extends string = string> {
  readonly name: Surface;
  readonly context: DesktopPluginSurfaceContext<Surface>;
  readonly children?: ReactNode;
}

export interface PluginSurfaceComponent {
  <Surface extends string = string>(props: PluginSurfaceProps<Surface>): ReactNode;
}

export interface DesktopSelectComponent {
  <T extends string = string>(props: SelectProps<T>): ReactNode;
}

export interface DesktopSegmentedControlComponent {
  <T extends string = string>(props: SegmentedControlProps<T>): ReactNode;
}

export interface ToolDisclosureProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly expandable?: boolean;
  readonly title: ReactNode;
  readonly icon?: ReactNode;
  readonly callId?: string;
  readonly children?: ReactNode;
}

export interface RunningShimmerProps {
  readonly active?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

export interface LayerBoundaryProps {
  readonly active?: boolean;
  readonly blocksNativeViews?: boolean;
  readonly children: ReactNode;
}

export interface DesktopPluginUiComponents {
  readonly LayerBoundary: ComponentType<LayerBoundaryProps>;
  readonly ToolDisclosure: ComponentType<ToolDisclosureProps>;
  readonly RunningShimmer: ComponentType<RunningShimmerProps>;
  readonly PluginSurface: PluginSurfaceComponent;
  readonly Button: ComponentType<ButtonProps>;
  readonly IconButton: ComponentType<IconButtonProps>;
  readonly Input: ComponentType<InputProps>;
  readonly Textarea: ComponentType<TextareaProps>;
  readonly Select: DesktopSelectComponent;
  readonly SegmentedControl: DesktopSegmentedControlComponent;
  readonly Checkbox: ComponentType<CheckboxProps>;
  readonly Spinner: ComponentType<SpinnerProps>;
  readonly Skeleton: ComponentType<SkeletonProps>;
  readonly Slider: ComponentType<SliderProps>;
  readonly ActionTooltip: ComponentType<ActionTooltipProps>;
  readonly Combobox: ComponentType<ComboboxProps>;
  readonly ModalDialog: ComponentType<ModalDialogProps>;
  readonly ModalFooter: ComponentType<ModalFooterProps>;
  readonly ModalHeader: ComponentType<ModalHeaderProps>;
  readonly PillSwitch: ComponentType<PillSwitchProps>;
  readonly SettingsPanelShell: ComponentType<SettingsPanelShellProps>;
  readonly SettingsBreadcrumb: ComponentType<SettingsBreadcrumbProps>;
  readonly SettingsGroup: ComponentType<SettingsGroupProps>;
  readonly SettingsRow: ComponentType<SettingsRowProps>;
  readonly InlineDiff: ComponentType<InlineDiffProps>;
  readonly Markdown: ComponentType<MarkdownProps>;
  readonly AgentAvatar: ComponentType<AgentAvatarProps>;
  readonly UserAvatar: ComponentType<UserAvatarProps>;
  readonly PersonalMascot: ComponentType<PersonalMascotProps>;
  readonly Menu: ComponentType<MenuProps>;
  readonly SplitButton: ComponentType<SplitButtonProps>;
  readonly CatalogPage: ComponentType<CatalogPageProps>;
  readonly CatalogToolbarButton: ComponentType<CatalogToolbarButtonProps>;
  readonly CatalogSection: ComponentType<CatalogSectionProps>;
  readonly SummarySection: ComponentType<SummarySectionProps>;
  readonly SummaryRow: ComponentType<SummaryRowProps>;
  readonly SidebarRow: ComponentType<SidebarRowProps>;
  readonly MascotOutfit: ComponentType<MascotOutfitProps>;
  readonly WorkspaceName: ComponentType<WorkspaceNameProps>;
}

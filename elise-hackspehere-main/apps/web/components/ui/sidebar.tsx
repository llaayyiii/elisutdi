'use client'
import { cva, type VariantProps } from 'class-variance-authority'
import { PanelLeftIcon } from 'lucide-react'
import { Slot } from 'radix-ui'
import { type ComponentProps, type CSSProperties, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

export const SIDEBAR_COOKIE = 'sidebar_state'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 7
const WIDTH = '16rem'
const WIDTH_MOBILE = '18rem'
const WIDTH_ICON = '3rem'

type SidebarState = {
  state: 'expanded' | 'collapsed'
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
}

const SidebarContext = createContext<SidebarState | null>(null)

export function useSidebar() {
  const ctx = useContext(SidebarContext)
  if (!ctx) throw new Error('useSidebar dipakai di luar SidebarProvider')
  return ctx
}

export function SidebarProvider({
  defaultOpen = true,
  className,
  style,
  children,
  ...props
}: ComponentProps<'div'> & { defaultOpen?: boolean }) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = useState(false)
  const [open, setOpenState] = useState(defaultOpen)
  const setOpen = useCallback((value: boolean) => {
    setOpenState(value)
    // biome-ignore lint/suspicious/noDocumentCookie: a plain preference cookie read by the server layout; Cookie Store API is not in every browser
    document.cookie = `${SIDEBAR_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`
  }, [])
  const toggleSidebar = useCallback(() => (isMobile ? setOpenMobile(o => !o) : setOpen(!open)), [isMobile, open, setOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'b' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleSidebar])

  const value = useMemo<SidebarState>(
    () => ({ state: open ? 'expanded' : 'collapsed', open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar }),
    [open, setOpen, isMobile, openMobile, toggleSidebar],
  )

  return (
    <SidebarContext.Provider value={value}>
      <div
        data-slot="sidebar-wrapper"
        style={{ '--sidebar-width': WIDTH, '--sidebar-width-icon': WIDTH_ICON, ...style } as CSSProperties}
        className={cn('group/sidebar-wrapper flex min-h-svh w-full', className)}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  )
}

export function Sidebar({
  className,
  children,
  title,
  description,
  closeLabel,
  ...props
}: ComponentProps<'div'> & { title: string; description: string; closeLabel: string }) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          closeLabel={closeLabel}
          className="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground"
          style={{ '--sidebar-width': WIDTH_MOBILE } as CSSProperties}
        >
          <SheetTitle className="sr-only">{title}</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <div
      className="group peer hidden text-sidebar-foreground md:flex"
      data-state={state}
      data-collapsible={state === 'collapsed' ? 'icon' : ''}
      data-slot="sidebar"
    >
      <div
        data-slot="sidebar-gap"
        className="relative w-(--sidebar-width) self-stretch border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-linear group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
      />
      <div
        data-slot="sidebar-container"
        className={cn(
          'fixed inset-y-0 left-0 z-10 hidden w-(--sidebar-width) border-r border-sidebar-border transition-[left,width] duration-200 ease-linear group-data-[collapsible=icon]:w-(--sidebar-width-icon) md:flex',
          className,
        )}
        {...props}
      >
        <div data-sidebar="sidebar" className="flex size-full flex-col bg-sidebar">
          {children}
        </div>
      </div>
    </div>
  )
}

export function SidebarTrigger({ className, label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <Button data-sidebar="trigger" variant="ghost" size="icon-sm" className={className} onClick={toggleSidebar} {...props}>
      <PanelLeftIcon />
      <span className="sr-only">{label}</span>
    </Button>
  )
}

export function SidebarRail({ label }: { label: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      data-sidebar="rail"
      aria-label={label}
      tabIndex={-1}
      onClick={toggleSidebar}
      title={label}
      className="absolute inset-y-0 -right-4 z-20 hidden w-4 -translate-x-1/2 cursor-w-resize transition-all ease-linear group-data-[collapsible=icon]:cursor-e-resize after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex"
    />
  )
}

export const SidebarInset = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-slot="sidebar-inset" className={cn('relative flex w-full min-w-0 flex-1 flex-col bg-background', className)} {...p} />
)
export const SidebarHeader = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-sidebar="header" className={cn('flex flex-col gap-2 p-2', className)} {...p} />
)
export const SidebarFooter = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-sidebar="footer" className={cn('flex flex-col gap-2 p-2', className)} {...p} />
)
export const SidebarContent = ({ className, ...p }: ComponentProps<'div'>) => (
  <div
    data-sidebar="content"
    className={cn('no-scrollbar flex min-h-0 flex-1 flex-col overflow-auto group-data-[collapsible=icon]:overflow-hidden', className)}
    {...p}
  />
)
export const SidebarGroup = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-sidebar="group" className={cn('relative flex w-full min-w-0 flex-col p-2', className)} {...p} />
)
export const SidebarGroupLabel = ({ className, ...p }: ComponentProps<'div'>) => (
  <div
    data-sidebar="group-label"
    className={cn(
      'flex h-8 shrink-0 items-center rounded-md px-2 font-mono text-[10px] tracking-wider text-sidebar-foreground/55 uppercase transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0',
      className,
    )}
    {...p}
  />
)
export const SidebarMenu = ({ className, ...p }: ComponentProps<'ul'>) => (
  <ul data-sidebar="menu" className={cn('flex w-full min-w-0 flex-col gap-0.5', className)} {...p} />
)
export const SidebarMenuItem = ({ className, ...p }: ComponentProps<'li'>) => (
  <li data-sidebar="menu-item" className={cn('group/menu-item relative', className)} {...p} />
)

const menuButton = cva(
  'peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 data-active:bg-sidebar-primary data-active:font-medium data-active:text-sidebar-primary-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate',
  {
    variants: {
      size: { default: 'h-9 text-sm', lg: 'h-12 text-sm group-data-[collapsible=icon]:p-0!' },
    },
    defaultVariants: { size: 'default' },
  },
)

export function SidebarMenuButton({
  asChild = false,
  isActive = false,
  size = 'default',
  tooltip,
  className,
  ...props
}: ComponentProps<'button'> & { asChild?: boolean; isActive?: boolean; tooltip?: string } & VariantProps<typeof menuButton>) {
  const Comp = asChild ? Slot.Root : 'button'
  const { isMobile, state } = useSidebar()
  const button = (
    <Comp data-sidebar="menu-button" data-size={size} data-active={isActive} className={cn(menuButton({ size }), className)} {...props} />
  )
  if (!tooltip) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right" align="center" hidden={state !== 'collapsed' || isMobile}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

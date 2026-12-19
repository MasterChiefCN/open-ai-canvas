import type { MouseEvent } from "react";
import { Link, useLocation, type LinkProps } from "react-router";

import { useAuthLoginMode } from "@/hooks/use-auth-entry";
import { authPageURL, type AuthView } from "@/lib/auth-entry";
import { isGuestWorkspacePath } from "@/lib/guest-workspace";
import { useAuthDialogStore } from "@/stores/use-auth-dialog-store";
import { useUserStore } from "@/stores/use-user-store";

type AuthLoginLinkProps = Omit<LinkProps, "to"> & { view?: AuthView; destination?: string };

/**
 * 弹窗模式下原地登录，取消时保留当前输入。新标签页和独立登录页继续交给路由守卫。
 */
export function AuthLoginLink({ view = "login", destination, onClick, ...props }: AuthLoginLinkProps) {
    const location = useLocation();
    const mode = useAuthLoginMode();
    const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || mode !== "modal") return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        useAuthDialogStore.getState().openDialog(view, destination ?? null);
    };
    return <Link {...props} to={destination ?? authPageURL(view, location.pathname + location.search)} onClick={handleClick} />;
}

/** 侧栏、工作台卡片和快捷工具共用真实站内地址。 */
export function WorkspaceEntryLink({ to, ...props }: Omit<LinkProps, "to"> & { to: string }) {
    const signedIn = useUserStore((state) => Boolean(state.user));
    if (signedIn || isGuestWorkspacePath(to)) return <Link {...props} to={to} />;
    return <AuthLoginLink {...props} destination={to} />;
}

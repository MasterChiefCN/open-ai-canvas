import { http } from "./request";

export type MembershipPeriod = { id: string; source: "payment" | "redeem"; productId?: string; productName: string; membershipGroup: string; membershipGroupName?: string; startsAt: string; endsAt: string };
export type MembershipStatus = { salesEnabled: boolean; baseGroup: string; baseGroupName?: string; effectiveGroup?: string; effectiveEndsAt?: string; periods: MembershipPeriod[] };
export const getMembership = () => http.get<MembershipStatus>("/payments/membership");
export const setMembershipSales = (enabled: boolean) => http.put("/admin/payments/membership/sales", { enabled });

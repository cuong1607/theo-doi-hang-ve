import type { Metadata } from "next";
import Link from "next/link";
import { FolderUp, Image as ImageIcon, Layers, Ruler, ShoppingBag, Smartphone } from "lucide-react";

import { hasPermission } from "@/lib/auth/permissions";
import { getPurchasingOverviewStats } from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";

export const metadata: Metadata = { title: "Gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingAppPage() {
  const { profile } = await requirePurchasingPage("purchasing:view");
  const canManage = hasPermission(profile.role, "purchasing:manage");
  const canImport = hasPermission(profile.role, "purchasing:import");
  const stats = await getPurchasingOverviewStats();

  const shortcuts = [
    ...(canManage
      ? [
          {
            href: "/apps/purchasing/groups",
            title: "Nhóm & kích thước",
            description: "Quản lý nhóm sản phẩm và bộ kích thước mặc định theo nhóm.",
            icon: Layers,
            badge: `${stats.activeGroups}/${stats.totalGroups} nhóm`,
          },
          {
            href: "/apps/purchasing/catalog",
            title: "Danh mục mẫu",
            description: "Xem dạng lưới/bảng, thêm/sửa mẫu, upload ảnh và thao tác hàng loạt.",
            icon: ImageIcon,
            badge: `${stats.activeProducts} mẫu đang bán`,
          },
        ]
      : []),
    ...(canImport
      ? [
          {
            href: "/apps/purchasing/import",
            title: "Import hàng loạt",
            description: "Quét thư mục ảnh từ máy tính, xem trước trùng lặp và import theo lô.",
            icon: FolderUp,
            badge: "Ưu tiên",
          },
        ]
      : []),
    {
      href: "/apps/purchasing/call",
      title: "Tạo đơn gọi hàng",
      description: "Chọn mẫu, kích thước và số lượng để sinh text và ảnh gọi hàng.",
      icon: ShoppingBag,
      badge: "Phase 04–05",
    },
    {
      href: "/apps/purchasing/mobile",
      title: "Bản di động (PWA)",
      description: "Giao diện gọi hàng tối ưu điện thoại & chia sẻ ảnh trực tiếp sang Zalo.",
      icon: Smartphone,
      badge: "Phase 06",
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Gọi hàng"
        description="Tổng quan danh mục sản phẩm gọi hàng — dùng chung giữa Admin Web và PWA Mobile."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Layers className="size-4" /> Nhóm sản phẩm
            </CardDescription>
            <CardTitle className="text-2xl">{stats.activeGroups}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {stats.totalGroups} tổng số nhóm ({stats.totalGroups - stats.activeGroups} đang ẩn)
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <ImageIcon className="size-4" /> Mẫu phân loại
            </CardDescription>
            <CardTitle className="text-2xl">{stats.activeProducts}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {stats.totalProducts} tổng số mẫu ({stats.totalProducts - stats.activeProducts} đang ẩn)
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Ruler className="size-4" /> Biến thể kích thước
            </CardDescription>
            <CardTitle className="text-2xl">{stats.totalVariants}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Kích thước đang hoạt động</CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Mẫu thiếu ảnh gốc</CardDescription>
            <CardTitle className="text-2xl">{stats.productsMissingImage}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {stats.productsMissingImage === 0 ? "Tất cả mẫu đang hoạt động đều có ảnh" : "Cần bổ sung ảnh để sinh ảnh gọi hàng"}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shortcuts.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className="group block">
              <Card className="h-full transition-colors group-hover:border-primary/40 group-hover:bg-muted/30">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold">
                      <Icon className="size-4 text-primary" />
                      <span>{item.title}</span>
                    </div>
                    <Badge variant="secondary" className="text-[11px]">
                      {item.badge}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">{item.description}</CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </PageContainer>
  );
}

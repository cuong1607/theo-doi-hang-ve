import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";

export interface PurchasingRouteLink {
  href: string;
  label: string;
  description: string;
}

export function PurchasingFoundationPlaceholder({
  title,
  description,
  phaseLabel,
  plannedItems,
  links,
}: {
  title: string;
  description: string;
  phaseLabel: string;
  plannedItems: readonly string[];
  links?: readonly PurchasingRouteLink[];
}) {
  return (
    <PageContainer>
      <PageHeader
        title={title}
        description={description}
        meta={<Badge variant="secondary">{phaseLabel}</Badge>}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Khung điều hướng & phân quyền đã sẵn sàng</CardTitle>
          <CardDescription>
            Màn hình này đang ở giai đoạn nền tảng (Phase 02). Chức năng chi tiết sẽ được triển khai ở các phase tiếp theo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
            {plannedItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          {links && links.length > 0 && (
            <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-3">
              {links.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg border p-3 transition-colors hover:bg-muted/50"
                >
                  <div className="text-sm font-medium">{item.label}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{item.description}</div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}

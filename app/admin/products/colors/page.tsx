import AdminPageHeader from "@/components/admin/AdminPageHeader";
import BulkColorEditor from "@/components/admin/BulkColorEditor";
import { Metadata } from "next";
import Link from "next/link";
import React from "react";

export const metadata: Metadata = {
  title: "Кольори — Logic Clothes Admin",
};

export default function ProductColorsPage() {
  return (
    <div>
      <AdminPageHeader
        title="Редагування кольорів"
        description="Швидко виправте колір для багатьох товарів зі старого сайту — оберіть відтінок з палітри та назву на картці."
        crumbs={[
          { label: "Товари", href: "/admin/products" },
          { label: "Кольори" },
        ]}
        actions={
          <Link href="/admin/products" className="admin-btn-secondary">
            До списку товарів
          </Link>
        }
      />
      <BulkColorEditor />
    </div>
  );
}

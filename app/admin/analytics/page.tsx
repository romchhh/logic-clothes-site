import type { Metadata } from "next";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import AnalyticsDashboard from "@/components/admin/AnalyticsDashboard";

export const metadata: Metadata = {
  title: "Аналітика — Logic Clothes Admin",
  description: "Відвідування, аудиторія та джерела трафіку",
};

export default function AdminAnalyticsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Аналітика"
        description="Відвідування, аудиторія, джерела трафіку та жива стрічка візитів."
        crumbs={[{ label: "Аналітика" }]}
      />
      <AnalyticsDashboard />
    </div>
  );
}

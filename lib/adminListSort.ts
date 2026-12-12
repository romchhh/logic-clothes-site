import { sortProductsByCreatedAt } from "@/lib/productSort";

export type AdminListSort = "name-asc" | "name-desc" | "date-desc" | "date-asc";

export function parseAdminListSort(
  v: string | null | undefined
): AdminListSort {
  if (
    v === "name-asc" ||
    v === "name-desc" ||
    v === "date-desc" ||
    v === "date-asc"
  ) {
    return v;
  }
  return "name-asc";
}

export function sortByNameAndDate<
  T extends { id: string; name: string; createdAt?: string },
>(list: T[], sort: AdminListSort): T[] {
  if (sort === "name-asc") {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, "uk"));
  }
  if (sort === "name-desc") {
    return [...list].sort((a, b) => b.name.localeCompare(a.name, "uk"));
  }
  return sortProductsByCreatedAt(
    list,
    sort === "date-desc" ? "desc" : "asc"
  );
}

export const ADMIN_LIST_SORT_OPTIONS: { value: AdminListSort; label: string }[] =
  [
    { value: "name-asc", label: "А → Я" },
    { value: "name-desc", label: "Я → А" },
    { value: "date-desc", label: "Додано: новіші" },
    { value: "date-asc", label: "Додано: старіші" },
  ];

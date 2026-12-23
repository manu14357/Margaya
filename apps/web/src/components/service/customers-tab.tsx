import { CustomersList } from "@/components/customers/customers-list";
import type { ModuleTabProps } from "@/lib/module-search";

export function CustomersTab(props: ModuleTabProps) {
  return <CustomersList {...props} app="service" />;
}

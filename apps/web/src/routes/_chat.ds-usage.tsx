import { createFileRoute } from "@tanstack/react-router";

import { DsUsagePage } from "../components/ds-usage/DsUsagePage";

export const Route = createFileRoute("/_chat/ds-usage")({
  component: DsUsagePage,
});

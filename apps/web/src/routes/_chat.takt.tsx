import { createFileRoute } from "@tanstack/react-router";

import { TaktPage } from "../components/takt/TaktPage";

export const Route = createFileRoute("/_chat/takt")({
  component: TaktPage,
});

import { createFileRoute } from "@tanstack/react-router";

import { TaktWebUiPage } from "../components/takt/TaktWebUiPage";

export const Route = createFileRoute("/_chat/takt-ui")({
  component: TaktWebUiPage,
});

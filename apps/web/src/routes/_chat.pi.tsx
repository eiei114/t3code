import { createFileRoute } from "@tanstack/react-router";

import { PiExtensionsPage } from "../components/pi/PiExtensionsPage";

export const Route = createFileRoute("/_chat/pi")({
  component: PiExtensionsPage,
});

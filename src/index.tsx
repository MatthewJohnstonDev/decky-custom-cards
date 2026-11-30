import React from "react";
import { definePlugin } from "@decky/api";
import { staticClasses } from "@decky/ui";
import { FaLayerGroup } from "react-icons/fa";
import { cardOverlayController } from "./cardOverlayController";
import { SettingsPanel } from "./components/SettingsPanel";

export default definePlugin(() => {
  cardOverlayController.start().catch(() => {});

  return {
    name: "Custom Cards",
    titleView: <div className={staticClasses.Title}>Custom Cards</div>,
    content: <SettingsPanel controller={cardOverlayController} />,
    icon: <FaLayerGroup />,
    onDismount() {
      cardOverlayController.stop();
    },
  };
});

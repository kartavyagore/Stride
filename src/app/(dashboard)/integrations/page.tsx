import { RouteImporter } from "@/components/activities/route-importer";
import { MiBandConnector } from "@/components/integrations/mi-band-connector";
import { HEALTH_INTEGRATION_CATALOG } from "@/features/integrations/catalog";

export const metadata = {
  title: "Import & Health Integrations",
};

export default function IntegrationsPage() {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Wearables, Sensors &amp; File Imports
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Import &amp; Health Integrations
        </h1>
        <p className="text-sm text-muted-foreground">
          Pair your Xiaomi Mi Band 3 live over Web Bluetooth, import Zepp Life CSV exports,
          or upload full binary .FIT, .GPX, and .TCX workout files.
        </p>
      </div>

      <MiBandConnector />

      <RouteImporter catalog={HEALTH_INTEGRATION_CATALOG} />
    </div>
  );
}

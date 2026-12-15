import Chat from "./chat";
import { activeModel } from "./model-config";
import { listSkills } from "./registry";

export const dynamic = "force-dynamic";

export default async function Page() {
  const [registry, model] = await Promise.all([listSkills(), activeModel().catch(() => null)]);
  return <Chat model={model} registry={registry} />;
}

import Chat from "./components/chat/chat";
import { activeModel } from "./lib/model-config";
import { listSkills } from "./lib/registry";

export const dynamic = "force-dynamic";

export default async function Page() {
  const [registry, model] = await Promise.all([listSkills(), activeModel().catch(() => null)]);
  return <Chat model={model} registry={registry} />;
}

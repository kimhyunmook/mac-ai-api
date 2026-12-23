import { redirect } from "next/navigation";

export default function HuggingFacePage() {
  redirect("/training?mode=dataset&source=hub");
}

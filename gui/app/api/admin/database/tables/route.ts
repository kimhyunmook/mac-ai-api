import { change } from "../change";

function forward(request: Request) {
  return change(request, "tables");
}

export { forward as POST, forward as PATCH, forward as DELETE };

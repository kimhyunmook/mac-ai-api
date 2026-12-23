import { change } from "../change";

function forward(request: Request) {
  return change(request, "records");
}

export { forward as POST, forward as PATCH, forward as DELETE };

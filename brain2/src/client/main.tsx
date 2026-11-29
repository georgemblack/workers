import { render } from "preact";
import { App } from "./components/App";
import { ImportPage } from "./components/ImportPage";

const page = location.pathname === "/admin/import" ? <ImportPage /> : <App />;
const root = document.getElementById("app");
if (!root) {
  throw new Error("The page has no #app element");
}
render(page, root);

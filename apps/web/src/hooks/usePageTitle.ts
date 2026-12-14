import { useEffect } from "react";
import { pageTitle } from "../lib/nav";

// Names the browser tab after the page, such as "My tickets · Org Events", so open tabs and the history are easy to tell
// apart. Every page calls it.
export const usePageTitle = (name?: string | null) => {
  useEffect(() => {
    document.title = pageTitle(name);
  }, [name]);
};

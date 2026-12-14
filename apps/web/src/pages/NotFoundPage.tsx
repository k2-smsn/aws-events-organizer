import { Compass } from "lucide-react";
import { Link } from "react-router";
import { EmptyState, primaryButton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export const NotFoundPage = () => {
  usePageTitle("Page not found");
  return (
  <EmptyState
    icon={<Compass className="h-6 w-6" aria-hidden="true" />}
    title="Page not found"
    action={
      <Link to="/" className={primaryButton}>
        Back to events
      </Link>
    }
  >
    This address does not lead anywhere. It may be mistyped, or the page has moved.
  </EmptyState>
  );
};

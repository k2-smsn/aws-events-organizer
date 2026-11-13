import { Link } from "react-router";

export const NotFoundPage = () => (
  <div className="py-10 text-center">
    <h1 className="text-2xl font-semibold">Page not found</h1>
    <p className="mt-2 text-sm text-slate-600">
      <Link to="/" className="font-medium text-indigo-700 hover:underline">
        Back to events
      </Link>
    </p>
  </div>
);

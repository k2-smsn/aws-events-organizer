import { lazy } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { InboxPage } from "./pages/InboxPage";
import { MyTicketsPage } from "./pages/MyTicketsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OrgsPage } from "./pages/OrgsPage";
import { PaymentsPage } from "./pages/PaymentsPage";
import { SignInPage } from "./pages/SignInPage";
import { SignUpPage } from "./pages/SignUpPage";

// Pages mostly officers use are loaded only when opened, so students download less (Layout shows a spinner meanwhile).
const OrgPage = lazy(() => import("./pages/OrgPage").then((m) => ({ default: m.OrgPage })));
const EventCreatePage = lazy(() => import("./pages/EventCreatePage").then((m) => ({ default: m.EventCreatePage })));
const EventEditPage = lazy(() => import("./pages/EventEditPage").then((m) => ({ default: m.EventEditPage })));
const ScanPage = lazy(() => import("./pages/ScanPage").then((m) => ({ default: m.ScanPage })));
const ScanEventPage = lazy(() => import("./pages/ScanEventPage").then((m) => ({ default: m.ScanEventPage })));
const AdminPage = lazy(() => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })));

// Sign-in and sign-up are open; everything inside RequireAuth needs a signed-in user.
const App = () => (
  <BrowserRouter>
    <Routes>
      <Route element={<Layout />}>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<EventsPage />} />
          <Route path="/events/:eventId" element={<EventDetailPage />} />
          <Route path="/tickets" element={<MyTicketsPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/orgs" element={<OrgsPage />} />
          <Route path="/orgs/:orgId" element={<OrgPage />} />
          <Route path="/orgs/:orgId/events/new" element={<EventCreatePage />} />
          <Route path="/orgs/:orgId/events/:eventId/edit" element={<EventEditPage />} />
          <Route path="/scan" element={<ScanPage />} />
          <Route path="/scan/:eventId" element={<ScanEventPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  </BrowserRouter>
);

export default App;

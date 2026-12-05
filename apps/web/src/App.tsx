import { BrowserRouter, Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { InboxPage } from "./pages/InboxPage";
import { MyTicketsPage } from "./pages/MyTicketsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OrgPage } from "./pages/OrgPage";
import { OrgsPage } from "./pages/OrgsPage";
import { ScanEventPage } from "./pages/ScanEventPage";
import { ScanPage } from "./pages/ScanPage";
import { SignInPage } from "./pages/SignInPage";
import { SignUpPage } from "./pages/SignUpPage";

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
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/orgs" element={<OrgsPage />} />
          <Route path="/orgs/:orgId" element={<OrgPage />} />
          <Route path="/scan" element={<ScanPage />} />
          <Route path="/scan/:eventId" element={<ScanEventPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  </BrowserRouter>
);

export default App;

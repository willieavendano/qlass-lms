export { default } from "next-auth/middleware";

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/class/:path*",
    "/admin/:path*",
    "/settings/:path*",
    "/reviews/:path*",
    "/api/dashboard/:path*",
    "/api/classes/:path*",
    "/api/assignments/:path*",
    "/api/grades/:path*",
    "/api/notifications/:path*",
    "/api/reviews/:path*",
    "/api/admin/:path*",
    "/api/settings/:path*",
    "/api/me",
    "/api/me/:path*",
    "/api/uploads/:path*",
    "/api/import/:path*",
  ],
};

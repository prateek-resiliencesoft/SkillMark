"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { trpc } from "@/lib/trpc/client";
import { AuthProvider } from "@/components/auth-provider";
import { AppLocaleProvider } from "@/components/app-locale-provider";
import { OrgProvider } from "@/components/org-provider";
import { ProjectProvider } from "@/components/project-provider";
import { ThemeProvider } from "next-themes";
import { ThemeTransitionProvider } from "@/components/ui/theme-transition";
import superjson from "superjson";

function getBaseUrl() {
  if (typeof window !== "undefined") return "";
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            cacheTime: 5 * 60 * 1000,
            refetchOnWindowFocus: false,
            refetchOnMount: false,
          },
        },
      }),
  );
  const [trpcClient] = useState(() =>
    trpc.createClient({
      transformer: superjson,
      links: [
        httpBatchLink({
          url: `${getBaseUrl()}/api/trpc`,
          // Proxy empty 504 → bare res.json() throws "Unexpected end of JSON input".
          fetch: async (input, init) => {
            const res = await fetch(input, init);
            const text = await res.text().catch(() => "");
            if (!text.trim()) {
              throw new Error(
                res.status === 408 || res.status === 502 || res.status === 504 || res.status === 0
                  ? "The server took too long to respond. Please try again."
                  : `Request failed (HTTP ${res.status || 0}). Please try again.`,
              );
            }
            return new Response(text, {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers,
            });
          },
        }),
      ],
    }),
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AppLocaleProvider>
            <OrgProvider>
              <ProjectProvider>
                <ThemeProvider
                  attribute="class"
                  defaultTheme="light"
                  enableSystem={true}
                  disableTransitionOnChange
                >
                  <ThemeTransitionProvider>
                    {children}
                  </ThemeTransitionProvider>
                </ThemeProvider>
              </ProjectProvider>
            </OrgProvider>
          </AppLocaleProvider>
        </AuthProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );
}

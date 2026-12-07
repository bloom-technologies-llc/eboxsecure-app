"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/clerk-expo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, loggerLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import SuperJSON from "superjson";

import type { AppRouter } from "@ebox/client-api";

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 30 * 1000,
      },
    },
  });

let clientQueryClientSingleton: QueryClient | undefined = undefined;
const getQueryClient = () => {
  if (typeof window === "undefined") {
    // Server: always make a new query client
    return createQueryClient();
  } else {
    // Browser: use singleton pattern to keep the same query client
    return (clientQueryClientSingleton ??= createQueryClient());
  }
};

export const api = createTRPCReact<AppRouter>();

export function TRPCReactProvider(props: { children: React.ReactNode }) {
  const queryClient = getQueryClient();
  const { getToken, isLoaded, userId } = useAuth();

  // The query cache outlives sign-out, so after switching accounts the next
  // user would see the previous user's cached orders. Drop it whenever the
  // signed-in user changes (sign-out included).
  const previousUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!isLoaded) return;
    const current = userId ?? null;
    if (
      previousUserId.current !== undefined &&
      previousUserId.current !== current
    ) {
      queryClient.clear();
    }
    previousUserId.current = current;
  }, [isLoaded, userId, queryClient]);

  const [trpcClient] = useState(() =>
    api.createClient({
      links: [
        loggerLink({
          enabled: (op) =>
            process.env.NODE_ENV === "development" ||
            (op.direction === "down" && op.result instanceof Error),
        }),
        httpBatchLink({
          transformer: SuperJSON,
          url: getBaseUrl() + "/api/trpc",
          headers: async () => {
            const headers = new Headers();
            headers.set("x-trpc-source", "expo-react");
            headers.set("application-source", "eboxsecure-client-mobile");

            // Add authentication token
            try {
              const token = await getToken();
              if (token) {
                // TODO: this may be stripped in production
                headers.set("authorization", `Bearer ${token}`);
              }
            } catch (error) {
              console.warn("Failed to get auth token:", error);
            }

            return headers;
          },
        }),
      ],
    }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <api.Provider client={trpcClient} queryClient={queryClient}>
        {props.children}
      </api.Provider>
    </QueryClientProvider>
  );
}

export const getBaseUrl = () => {
  // Set per build profile in eas.json (EXPO_PUBLIC_API_URL); falls back to QA.
  return process.env.EXPO_PUBLIC_API_URL ?? `https://app-qa.eboxsecure.com`;
  // return `http://localhost:3000`;
};

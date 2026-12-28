import type { AppProps } from "next/app";
import React from "react";

import { Analytics } from "@vercel/analytics/react";
import { MotionConfig } from "motion/react";

import Banner from "@/components/banner";
import Meta from "@/components/Meta";
import { api } from "@/utils/trpc";

import "@/styles/globals.css";

function App({ Component, pageProps }: AppProps) {
  return (
    <MotionConfig reducedMotion='user'>
      <Meta />
      <Analytics />
      <div className='overflow-x-hidden'>
        <div className='fixed top-0 z-20 w-full'>
          <Banner />
        </div>
        <Component {...pageProps} />
      </div>
    </MotionConfig>
  );
}

export default api.withTRPC(App);

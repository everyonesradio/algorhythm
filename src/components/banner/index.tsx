import { useRouter } from "next/router";
import React from "react";

import Marquee from "react-fast-marquee";

import { useWaitlistJoined } from "@/hooks/use-waitlist-joined";

import { PiStarFourFill } from "react-icons/pi";

const Banner = () => {
  const router = useRouter();
  const currentRoute = router.pathname;

  const getBannerMessage = (route: string) => {
    if (route === "/scan-vinyl") {
      return "Scan your vinyl!";
    }
    return "Sign up for the waitlist to access our product demo!";
  };

  const bannerMessage = getBannerMessage(currentRoute);
  const joined = useWaitlistJoined();

  if (joined && currentRoute !== "/scan-vinyl") return null;

  return (
    <Marquee className='bg-black py-2' speed={75} autoFill={true}>
      <div className='flex items-center gap-4 pr-4'>
        <span className='text-md text-white font-eightbitdragon'>
          {bannerMessage}
        </span>
        <PiStarFourFill className='inline-block text-white' />
      </div>
    </Marquee>
  );
};

export default Banner;

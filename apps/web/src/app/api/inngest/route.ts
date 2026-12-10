import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/ingest-document";
import { cloudConnectionChanged, cloudMappingSync, cloudPoll, cloudPushRenewal, ingestionJobProcess } from "@/inngest/cloud";
import { publishDuePosts, refreshEngagement, weeklyAutopilot } from "@/inngest/scheduled";

// Long PDFs can take a while per step on Vercel.
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({ client: inngest, functions: [...functions, publishDuePosts, refreshEngagement, weeklyAutopilot, cloudPoll, cloudPushRenewal, cloudConnectionChanged, cloudMappingSync, ingestionJobProcess] });

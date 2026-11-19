declare global {
  namespace Express {
    interface Request {
      adminUserId?: string;
      adminEmail?: string;
      agentDeviceId?: string;
    }
  }
}

export {};

import * as React from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from "react-email";

export default function WorkspaceInvite({
  inviteUrl,
  workspace,
}: {
  inviteUrl?: string;
  workspace?: string;
}) {
  return (
    <Html>
      <Head />
      <Preview>Workspace invitation · subscriber.dev</Preview>
      <Body
        style={{
          backgroundColor: "#fff",
          color: "#232323",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <Container style={{ maxWidth: "520px", padding: "32px 16px" }}>
          <Heading style={{ fontSize: "20px" }}>
            Join a workspace on subscriber.dev
          </Heading>
          <Text>
            You’ve been invited to join <strong>{workspace}</strong> as a
            member. Sign in with this email address to review the invitation.
          </Text>
          <Button
            href={inviteUrl}
            style={{
              backgroundColor: "#232323",
              color: "white",
              padding: "12px 18px",
              borderRadius: "6px",
            }}
          >
            Review invitation
          </Button>
          <Text style={{ fontSize: "13px", color: "#686868" }}>
            This invitation expires in seven days. If you weren’t expecting it,
            you can ignore this email.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

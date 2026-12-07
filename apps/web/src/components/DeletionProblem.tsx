import { deletionProblem } from "../lib/account";
import { ErrorBox } from "./ui";

// Why an account was not deleted (13d), on the Me page and the admin page: every reason the API gave, or the one error.
export const DeletionProblem = ({ error, who }: { error: unknown; who: "Your" | "This" }) => {
  const { heading, lines } = deletionProblem(error, who);
  return (
    <ErrorBox>
      {heading ? (
        <>
          <p className="font-medium">{heading}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        lines[0]
      )}
    </ErrorBox>
  );
};

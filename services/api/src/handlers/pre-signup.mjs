//Alter sign up request for auto confirm and auto verify 
export const handler = async (event) => {
  event.response.autoConfirmUser = true;
  event.response.autoVerifyEmail = true;
  return event; 
};
import {env} from 'cloudflare:workers';
import {workspaceRoleForHost} from './public-site';
import {operationsRequest,requireOperationsRole} from './operations-access';
import {SignupError} from './signup-server';

export class OfficerAccessError extends Error {
 status:number;
 constructor(message:string,status=400){super(message);this.status=status;}
}
export function requireOfficerJson(request:Request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new OfficerAccessError('Use application/json for this request.',415);
 const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
 if(origin&&origin!==new URL(request.url).origin||site&&!['same-origin','none'].includes(site))throw new OfficerAccessError('Open this form in your LOKD workspace.',403);
}
export async function officerApiActor(request:Request,operations=false,review=false){
 const userId=request.headers.get('x-lokd-verified-user-id'),email=request.headers.get('x-lokd-verified-email');
 if(!userId||!email)throw new OfficerAccessError('Sign in to your account.',401);
 const role=workspaceRoleForHost(new URL(request.url).hostname);
 if(role&&role!==(operations?'operations':'officer'))throw new OfficerAccessError('Open the correct workspace.',403);
 if(!operations)return {userId,email,operations:false,owner:false};
 if(!env.DB)throw new OfficerAccessError('Operations storage unavailable.',503);
 try{
  const actor=await operationsRequest(env.DB,request);
  requireOperationsRole(actor,review?['compliance_reviewer']:['operations_controller','operations_owner']);
  return actor;
 }catch(error){
  if(error instanceof SignupError)throw new OfficerAccessError(error.message,error.status);
  throw error;
 }
}

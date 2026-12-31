const mongoose=require('mongoose');
// Only an opaque login identifier is retained. Never store the cookie or JWT.
const schema=new mongoose.Schema({
  _id:String,
  expiresAt:{type:Date,required:true,expires:0}
});
module.exports=mongoose.model('RevokedSession',schema);

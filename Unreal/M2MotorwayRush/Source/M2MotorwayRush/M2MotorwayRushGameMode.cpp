// Copyright Epic Games, Inc. All Rights Reserved.
// Use of this file is governed by the Unreal Engine End User License Agreement in LICENSE.txt (https://www.unrealengine.com/eula), unless a custom license from Epic governs your use.

#include "M2MotorwayRushGameMode.h"
#include "M2MotorwayRushPlayerController.h"

AM2MotorwayRushGameMode::AM2MotorwayRushGameMode()
{
	PlayerControllerClass = AM2MotorwayRushPlayerController::StaticClass();
}

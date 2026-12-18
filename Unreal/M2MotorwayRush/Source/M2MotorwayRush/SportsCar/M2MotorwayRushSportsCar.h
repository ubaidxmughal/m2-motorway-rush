// Copyright Epic Games, Inc. All Rights Reserved.
// Use of this file is governed by the Unreal Engine End User License Agreement in LICENSE.txt (https://www.unrealengine.com/eula), unless a custom license from Epic governs your use.

#pragma once

#include "CoreMinimal.h"
#include "M2MotorwayRushPawn.h"
#include "M2MotorwayRushSportsCar.generated.h"

/**
 *  Sports car wheeled vehicle implementation
 */
UCLASS(abstract)
class AM2MotorwayRushSportsCar : public AM2MotorwayRushPawn
{
	GENERATED_BODY()
	
public:

	AM2MotorwayRushSportsCar();
};
